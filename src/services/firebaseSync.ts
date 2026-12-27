import {
  applyActionCode,
  browserLocalPersistence,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  inMemoryPersistence,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithCredential,
  updateProfile,
  verifyPasswordResetCode,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  signInUser,
  signInWithGoogle as signInWithGooglePopupRaw,
  signOutUser,
} from '../firebase';
import {
  clearSyncedDigestsForUser,
  hasMatchingSyncedDigest,
  recordSyncedDigest,
} from './offlineSyncQueue';
import type {
  BookRecord,
  ProPlanTier,
  ProSubscriptionState,
  RevenueAnalyticsEvent,
  StoreBook,
} from '../types';
import { isHtmlFallbackResponse, resolveApiUrl } from './platformConfig';

export const ADMIN_PRIMARY_EMAIL = 'nooralam35@gmail.com';
const verifiedProfileUids = new Set<string>();

/**
 * Deterministically maps any raw book ID or cache key into a Firestore-safe document ID
 * matching ^[a-zA-Z0-9_\-]+$ and length <= 128.
 */
export function toSafeFirestoreDocId(rawId: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (cleaned.length >= 1 && cleaned.length <= 96 && cleaned === rawId) {
    return cleaned;
  }
  // Append deterministic FNV-1a hex hash so different raw keys never collide after sanitization
  let hash = 2166136261;
  for (let i = 0; i < rawId.length; i++) {
    hash ^= rawId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).padStart(8, '0');
  const prefix = (cleaned || 'doc').slice(0, 100);
  return `${prefix}_${hex}`.slice(0, 128);
}

export function isUserVerifiedForCloudSync(user: User | null | undefined): user is User {
  return Boolean(user && user.uid && user.emailVerified);
}

export function isAdminUser(user: User | null | undefined): user is User {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === ADMIN_PRIMARY_EMAIL.toLowerCase()
  );
}

// ── Firebase Auth Actions ───────────────────────────────────────────────────

let persistenceInitPromise: Promise<void> | null = null;

export function initAuthPersistence(): Promise<void> {
  if (!persistenceInitPromise) {
    persistenceInitPromise = setPersistence(auth, indexedDBLocalPersistence)
      .catch(() => setPersistence(auth, browserLocalPersistence))
      .catch(() => setPersistence(auth, inMemoryPersistence))
      .catch(() => {});
  }
  return persistenceInitPromise;
}

export async function signInWithGoogle(): Promise<User> {
  await initAuthPersistence();
  const cred = await signInWithGooglePopupRaw();
  return cred.user;
}

export async function signInWithGoogleCredential(idToken: string): Promise<User> {
  await initAuthPersistence();
  const credential = GoogleAuthProvider.credential(idToken);
  const cred = await signInWithCredential(auth, credential);
  return cred.user;
}

export async function signInWithEmailPassword(email: string, password: string): Promise<User> {
  await initAuthPersistence();
  const cred = await signInUser(email, password);
  return cred.user;
}

export async function registerWithEmailPassword(
  email: string,
  password: string,
  displayName?: string
): Promise<User> {
  await initAuthPersistence();
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (displayName && displayName.trim()) {
    await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 120) });
  }
  try {
    await sendEmailVerification(cred.user);
  } catch {
    // Verification email send is best-effort; UI informs user cleanly
  }
  return cred.user;
}

export async function sendPasswordResetEmailForUser(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function resendVerificationForCurrentUser(): Promise<void> {
  if (!auth.currentUser) throw new Error('Not signed in.');
  await sendEmailVerification(auth.currentUser);
}

export async function refreshCurrentUser(): Promise<User | null> {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  if (auth.currentUser.emailVerified) {
    await auth.currentUser.getIdToken(true).catch(() => {});
  }
  return auth.currentUser;
}

export async function updateUserDisplayName(user: User, displayName: string): Promise<string> {
  const clean = displayName.trim().slice(0, 120);
  if (!clean) {
    throw new Error('Display name cannot be empty.');
  }
  await updateProfile(user, { displayName: clean });
  if (isUserVerifiedForCloudSync(user)) {
    const userPath = `users/${user.uid}`;
    const ref = doc(db, 'users', user.uid);
    try {
      await ensureUserProfileOnce(user);
      await updateDoc(ref, {
        displayName: clean,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, userPath);
    }
  }
  return clean;
}

export async function inspectPasswordResetCode(oobCode: string): Promise<string> {
  return verifyPasswordResetCode(auth, oobCode);
}

export async function completePasswordResetWithCode(
  oobCode: string,
  newPassword: string
): Promise<void> {
  await confirmPasswordReset(auth, oobCode, newPassword);
}

export async function applyEmailVerificationCode(oobCode: string): Promise<void> {
  await applyActionCode(auth, oobCode);
  if (auth.currentUser) {
    await auth.currentUser.reload().catch(() => {});
    if (auth.currentUser.emailVerified) {
      await auth.currentUser.getIdToken(true).catch(() => {});
    }
  }
}

export async function signOutAccount(): Promise<void> {
  verifiedProfileUids.clear();
  clearSyncedDigestsForUser();
  await signOutUser();
}

export { signInUser, signOutUser };

// ── User Profile & Pro Plan Cloud Sync ──────────────────────────────────────

export interface CloudUserProfile {
  uid: string;
  email: string;
  displayName?: string;
  isProUser: boolean;
  proPlan: ProPlanTier;
  proPaymentRef?: string;
  proProofToken?: string;
}

async function ensureUserProfileOnce(user: User): Promise<void> {
  if (!isUserVerifiedForCloudSync(user)) return;
  if (verifiedProfileUids.has(user.uid)) return;
  await ensureAndLoadUserProfile(user);
}

export async function ensureAndLoadUserProfile(user: User): Promise<CloudUserProfile | null> {
  if (!isUserVerifiedForCloudSync(user)) return null;
  const userPath = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      verifiedProfileUids.add(user.uid);
      const data = snap.data();
      return {
        uid: user.uid,
        email: String(data.email || user.email || ''),
        displayName: typeof data.displayName === 'string' ? data.displayName : user.displayName || undefined,
        isProUser: Boolean(data.isProUser),
        proPlan:
          data.proPlan === 'monthly' || data.proPlan === 'yearly' ? data.proPlan : 'free',
        proPaymentRef: typeof data.proPaymentRef === 'string' ? data.proPaymentRef : undefined,
        proProofToken: typeof data.proProofToken === 'string' ? data.proProofToken : undefined,
      };
    }

    const email = (user.email || '').trim().slice(0, 254);
    const payload: Record<string, unknown> = {
      uid: user.uid,
      email,
      isProUser: false,
      proPlan: 'free',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (user.displayName && user.displayName.trim()) {
      payload.displayName = user.displayName.trim().slice(0, 120);
    }
    await setDoc(ref, payload);
    verifiedProfileUids.add(user.uid);
    return {
      uid: user.uid,
      email,
      displayName: typeof payload.displayName === 'string' ? payload.displayName : undefined,
      isProUser: false,
      proPlan: 'free',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, userPath);
  }
}

export async function syncVerifiedProSubscriptionToCloud(
  user: User,
  params: {
    proState: ProSubscriptionState;
    proofToken?: string;
  }
): Promise<void> {
  if (!isUserVerifiedForCloudSync(user)) return;
  const userPath = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    await ensureUserProfileOnce(user);
    if (params.proState.isProUser && params.proState.plan !== 'free') {
      const paymentRef = (params.proState.paymentRef || `BLPRO-${Date.now().toString(36)}`).slice(0, 120);
      const proofToken = (params.proofToken || '').slice(0, 256);
      if (proofToken.length < 32) {
        throw new Error('Server payment verification proof is required before updating Pro status.');
      }
      await updateDoc(ref, {
        isProUser: true,
        proPlan: params.proState.plan,
        proPaymentRef: paymentRef,
        proProofToken: proofToken,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        isProUser: false,
        proPlan: 'free',
        proPaymentRef: 'reverted-free',
        proProofToken: 'reverted-free',
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }
}

// ── Progress, Bookmarks & Voice Pitch Cloud Sync ────────────────────────────

export interface CloudProgressPayload {
  bookId: string;
  title?: string;
  chapterIndex: number;
  sentenceIndex: number;
  pageNumber: number;
  percentage: number;
  targetLang?: string;
  translationMode?: string;
  voiceProfileId?: string;
  voicePitch?: number;
  voiceRate?: number;
  bookmarks?: string[];
}

export async function syncReadingProgressToCloud(
  user: User,
  payload: CloudProgressPayload
): Promise<void> {
  if (!isUserVerifiedForCloudSync(user) || !payload.bookId) return;
  const safeBookId = toSafeFirestoreDocId(payload.bookId);
  const path = `users/${user.uid}/progress/${safeBookId}`;
  const ref = doc(db, 'users', user.uid, 'progress', safeBookId);

  const cleanBookmarks = Array.isArray(payload.bookmarks)
    ? payload.bookmarks
        .map((b) => String(b || '').trim().slice(0, 180))
        .filter(Boolean)
        .slice(0, 100)
    : [];

  const docData: Record<string, unknown> = {
    bookId: safeBookId,
    ownerId: user.uid,
    chapterIndex: Math.max(0, Math.floor(payload.chapterIndex || 0)),
    sentenceIndex: Math.max(0, Math.floor(payload.sentenceIndex || 0)),
    pageNumber: Math.max(1, Math.floor(payload.pageNumber || 1)),
    percentage: Math.max(0, Math.min(100, Math.round(payload.percentage || 0))),
  };
  if (payload.title) docData.title = payload.title.trim().slice(0, 240);
  if (payload.targetLang) docData.targetLang = payload.targetLang.trim().slice(0, 24);
  if (payload.translationMode) docData.translationMode = payload.translationMode.trim().slice(0, 32);
  if (payload.voiceProfileId) docData.voiceProfileId = payload.voiceProfileId.trim().slice(0, 64);
  if (typeof payload.voicePitch === 'number' && Number.isFinite(payload.voicePitch)) {
    docData.voicePitch = Math.max(-12, Math.min(12, Number(payload.voicePitch.toFixed(2))));
  }
  if (typeof payload.voiceRate === 'number' && Number.isFinite(payload.voiceRate)) {
    docData.voiceRate = Math.max(0.4, Math.min(3.0, Number(payload.voiceRate.toFixed(2))));
  }
  if (payload.bookmarks !== undefined) {
    docData.bookmarks = cleanBookmarks;
  }

  const entityKey = `${user.uid}::progress::${safeBookId}`;
  if (hasMatchingSyncedDigest(entityKey, docData)) {
    return;
  }

  try {
    await ensureUserProfileOnce(user);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const { bookId: _bookId, ownerId: _ownerId, ...updatable } = docData;
      await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, { ...docData, updatedAt: serverTimestamp() });
    }
    recordSyncedDigest(entityKey, docData);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadCloudProgressList(user: User): Promise<CloudProgressPayload[]> {
  if (!isUserVerifiedForCloudSync(user)) return [];
  const colPath = `users/${user.uid}/progress`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'progress'),
      where('ownerId', '==', user.uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        bookId: String(data.bookId || d.id),
        title: typeof data.title === 'string' ? data.title : undefined,
        chapterIndex: Number(data.chapterIndex) || 0,
        sentenceIndex: Number(data.sentenceIndex) || 0,
        pageNumber: Number(data.pageNumber) || 1,
        percentage: Number(data.percentage) || 0,
        targetLang: typeof data.targetLang === 'string' ? data.targetLang : undefined,
        translationMode: typeof data.translationMode === 'string' ? data.translationMode : undefined,
        voiceProfileId: typeof data.voiceProfileId === 'string' ? data.voiceProfileId : undefined,
        voicePitch: typeof data.voicePitch === 'number' ? data.voicePitch : undefined,
        voiceRate: typeof data.voiceRate === 'number' ? data.voiceRate : undefined,
        bookmarks: Array.isArray(data.bookmarks) ? data.bookmarks.map(String) : undefined,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

// ── Library Metadata Cloud Sync ─────────────────────────────────────────────

export interface CloudLibraryBookMeta {
  id: string;
  title: string;
  author: string;
  language: string;
  category: string;
  format: 'pdf' | 'epub' | 'txt' | 'web';
  sourceUrl?: string;
  totalPages?: number;
  totalWords?: number;
}

export async function syncLibraryBookToCloud(user: User, book: BookRecord): Promise<void> {
  if (!isUserVerifiedForCloudSync(user) || !book.id) return;
  const safeId = toSafeFirestoreDocId(book.id);
  const path = `users/${user.uid}/library/${safeId}`;
  const ref = doc(db, 'users', user.uid, 'library', safeId);

  const baseData: Record<string, unknown> = {
    id: safeId,
    ownerId: user.uid,
    title: (book.title || 'Untitled Book').trim().slice(0, 240),
    author: (book.author || 'Unknown Author').trim().slice(0, 180),
    language: (book.language || 'en').trim().slice(0, 32),
    category: (book.category || 'General').trim().slice(0, 80),
    format: book.format || 'web',
  };
  if (book.sourceUrl) baseData.sourceUrl = book.sourceUrl.trim().slice(0, 1000);
  if (typeof book.totalPages === 'number' && book.totalPages >= 0) {
    baseData.totalPages = Math.min(50000, Math.round(book.totalPages));
  }
  if (typeof book.totalWords === 'number' && book.totalWords >= 0) {
    baseData.totalWords = Math.round(book.totalWords);
  }

  const entityKey = `${user.uid}::library::${safeId}`;
  if (hasMatchingSyncedDigest(entityKey, baseData)) {
    return;
  }

  try {
    await ensureUserProfileOnce(user);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const { id: _id, ownerId: _ownerId, ...updatable } = baseData;
      await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ...baseData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    recordSyncedDigest(entityKey, baseData);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadCloudLibraryBooks(user: User): Promise<CloudLibraryBookMeta[]> {
  if (!isUserVerifiedForCloudSync(user)) return [];
  const colPath = `users/${user.uid}/library`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'library'),
      where('ownerId', '==', user.uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        title: String(data.title || 'Untitled'),
        author: String(data.author || 'Unknown Author'),
        language: String(data.language || 'en'),
        category: String(data.category || 'General'),
        format: (data.format as CloudLibraryBookMeta['format']) || 'web',
        sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined,
        totalPages: typeof data.totalPages === 'number' ? data.totalPages : undefined,
        totalWords: typeof data.totalWords === 'number' ? data.totalWords : undefined,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

// ── Cached Translations Cloud Sync ──────────────────────────────────────────

export async function syncTranslationToCloud(
  user: User,
  params: {
    cacheKey: string;
    bookId: string;
    targetLang: string;
    translationMode?: string;
    paragraphs: string[];
  }
): Promise<void> {
  if (!isUserVerifiedForCloudSync(user) || !params.cacheKey || !params.paragraphs.length) return;
  const safeDocId = toSafeFirestoreDocId(params.cacheKey);
  const path = `users/${user.uid}/translations/${safeDocId}`;
  const ref = doc(db, 'users', user.uid, 'translations', safeDocId);

  const boundedParas = params.paragraphs
    .slice(0, 150)
    .map((p) => String(p || '').slice(0, 3500));

  const transData = {
    ownerId: user.uid,
    cacheKey: params.cacheKey.slice(0, 180),
    bookId: toSafeFirestoreDocId(params.bookId || 'book'),
    targetLang: (params.targetLang || 'hi').slice(0, 24),
    translationMode: (params.translationMode || 'free').slice(0, 32),
    paragraphs: boundedParas,
  };

  const entityKey = `${user.uid}::translation::${safeDocId}`;
  if (hasMatchingSyncedDigest(entityKey, transData)) {
    return;
  }

  try {
    await ensureUserProfileOnce(user);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        bookId: transData.bookId,
        targetLang: transData.targetLang,
        translationMode: transData.translationMode,
        paragraphs: transData.paragraphs,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...transData,
        updatedAt: serverTimestamp(),
      });
    }
    recordSyncedDigest(entityKey, transData);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadCloudTranslations(
  user: User
): Promise<Record<string, string[]>> {
  if (!isUserVerifiedForCloudSync(user)) return {};
  const colPath = `users/${user.uid}/translations`;
  try {
    const q = query(
      collection(db, 'users', user.uid, 'translations'),
      where('ownerId', '==', user.uid),
      limit(40)
    );
    const snap = await getDocs(q);
    const out: Record<string, string[]> = {};
    for (const d of snap.docs) {
      const data = d.data();
      if (typeof data.cacheKey === 'string' && Array.isArray(data.paragraphs)) {
        out[data.cacheKey] = data.paragraphs.map(String);
      }
    }
    return out;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

// ── Storefront Catalog (`books_catalog`) ────────────────────────────────────

export async function loadCloudStoreCatalog(): Promise<StoreBook[]> {
  const colPath = 'books_catalog';
  try {
    const q = query(collection(db, colPath), limit(60));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        title: String(data.title || 'Untitled Book'),
        author: String(data.author || 'Various Authors'),
        isbn: typeof data.isbn === 'string' ? data.isbn : undefined,
        category: (data.category || 'Literature & Classics') as StoreBook['category'],
        coverUrl: typeof data.coverUrl === 'string' ? data.coverUrl : undefined,
        mrp: Number(data.mrp) || 299,
        price: Number(data.price) || 199,
        badgeText: typeof data.badgeText === 'string' ? data.badgeText : undefined,
        description: String(data.description || ''),
        inStock: data.inStock !== false,
        language: typeof data.language === 'string' ? data.language : 'English',
        rating: typeof data.rating === 'number' ? data.rating : 4.7,
        pages: typeof data.pages === 'number' ? data.pages : undefined,
        edition: typeof data.edition === 'string' ? data.edition : undefined,
        isBestSeller: Boolean(data.isBestSeller),
        createdAt: Date.now(),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function upsertCloudStoreBook(user: User, book: StoreBook): Promise<void> {
  if (!isAdminUser(user)) return;
  const safeId = toSafeFirestoreDocId(book.id);
  const path = `books_catalog/${safeId}`;
  const ref = doc(db, 'books_catalog', safeId);

  try {
    const existing = await getDoc(ref);
    const payload: Record<string, unknown> = {
      id: safeId,
      ownerId: user.uid,
      title: book.title.trim().slice(0, 240),
      author: book.author.trim().slice(0, 180),
      category: book.category.slice(0, 80),
      mrp: Math.max(1, Math.min(100000, Number(book.mrp) || 199)),
      price: Math.max(1, Math.min(Number(book.mrp) || 199, Number(book.price) || 199)),
      inStock: Boolean(book.inStock),
      updatedAt: serverTimestamp(),
    };
    if (book.isbn) payload.isbn = book.isbn.slice(0, 32);
    if (book.coverUrl) payload.coverUrl = book.coverUrl.slice(0, 1000);
    if (book.badgeText) payload.badgeText = book.badgeText.slice(0, 40);
    if (book.description) payload.description = book.description.slice(0, 2000);
    if (book.language) payload.language = book.language.slice(0, 64);
    if (typeof book.rating === 'number') payload.rating = Math.max(0, Math.min(5, book.rating));
    if (typeof book.pages === 'number') payload.pages = Math.max(0, Math.min(20000, book.pages));
    if (book.edition) payload.edition = book.edition.slice(0, 100);
    if (typeof book.isBestSeller === 'boolean') payload.isBestSeller = book.isBestSeller;

    if (existing.exists()) {
      await updateDoc(ref, payload);
    } else {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCloudStoreBook(user: User, bookId: string): Promise<void> {
  if (!isAdminUser(user)) return;
  const safeId = toSafeFirestoreDocId(bookId);
  const path = `books_catalog/${safeId}`;
  try {
    await deleteDoc(doc(db, 'books_catalog', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function approveWorkflowBookInstance(
  user: User,
  instanceId: string,
  options: {
    approved?: boolean;
    editedDescription?: string;
    notes?: string;
    book?: StoreBook;
  } = {}
): Promise<{ ok: boolean; error?: string }> {
  if (!isAdminUser(user)) {
    return { ok: false, error: 'Verified admin sign-in is required.' };
  }
  const idToken = await user.getIdToken();
  const res = await fetch(resolveApiUrl(`/api/admin/books/${encodeURIComponent(instanceId)}/approve`), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      approved: options.approved !== false,
      editedDescription: options.editedDescription,
      notes: options.notes,
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || payload.ok === false) {
    return { ok: false, error: payload.error || `Approval failed (${res.status}).` };
  }

  if (options.approved !== false && options.book) {
    await upsertCloudStoreBook(user, options.book);
  }
  return { ok: true };
}

export async function syncWorkflowPendingBooksToFirestore(user: User): Promise<StoreBook[]> {
  if (!isAdminUser(user)) return [];
  const idToken = await user.getIdToken();
  const res = await fetch(resolveApiUrl('/api/admin/books/pending-publish'), {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!res.ok || isHtmlFallbackResponse(res)) return [];
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    books?: Array<{
      id: string;
      title: string;
      author: string;
      isbn?: string;
      category: StoreBook['category'];
      coverUrl?: string;
      mrp: number;
      price: number;
      badgeText?: string;
      description: string;
      inStock: boolean;
      language?: string;
      rating?: number;
      pages?: number;
      edition?: string;
      isBestSeller?: boolean;
      receivedAt?: number;
    }>;
  };
  if (!data.ok || !Array.isArray(data.books) || data.books.length === 0) {
    return [];
  }

  const synced: StoreBook[] = [];
  for (const pending of data.books) {
    const storeBook: StoreBook = {
      id: pending.id,
      title: pending.title,
      author: pending.author,
      isbn: pending.isbn,
      category: (pending.category || 'Literature & Classics') as StoreBook['category'],
      coverUrl: pending.coverUrl,
      mrp: pending.mrp,
      price: pending.price,
      badgeText: pending.badgeText,
      description: pending.description || '',
      inStock: pending.inStock !== false,
      language: pending.language,
      rating: pending.rating,
      pages: pending.pages,
      edition: pending.edition,
      isBestSeller: pending.isBestSeller,
      createdAt: pending.receivedAt || Date.now(),
    };
    await upsertCloudStoreBook(user, storeBook);
    await fetch(resolveApiUrl(`/api/admin/books/${encodeURIComponent(pending.id)}/ack-published`), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    }).catch(() => {});
    synced.push(storeBook);
  }
  return synced;
}

// ── Analytics Events (`analytics_events`) ───────────────────────────────────

export async function logAnalyticsEventToCloud(
  user: User,
  ev: RevenueAnalyticsEvent
): Promise<void> {
  if (!isUserVerifiedForCloudSync(user)) return;
  const safeId = toSafeFirestoreDocId(ev.id);
  const path = `analytics_events/${safeId}`;
  const docData: Record<string, unknown> = {
    id: safeId,
    userId: user.uid,
    type: ev.type,
    createdAt: serverTimestamp(),
  };
  if (ev.platform) docData.platform = ev.platform.slice(0, 32);
  if (ev.bookId) docData.bookId = ev.bookId.slice(0, 128);
  if (ev.bookTitle) docData.bookTitle = ev.bookTitle.slice(0, 240);
  if (ev.source) docData.source = ev.source.slice(0, 64);
  if (ev.plan) docData.plan = ev.plan;

  try {
    await setDoc(doc(db, 'analytics_events', safeId), docData);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}
