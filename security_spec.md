# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Owner-Isolated Private Trees**: Documents under `/users/{userId}`, `/users/{userId}/progress/{bookId}`, `/users/{userId}/library/{bookId}`, and `/users/{userId}/translations/{translationId}` belong strictly to `userId` (`request.auth.uid == userId`, verified email required).
2. **Master Gate**: Subcollections under `/users/{userId}/*` require the parent `/users/{userId}` document to exist on writes and verify `ownerId == request.auth.uid`.
3. **Immutable Ownership & Timestamps**: `uid` / `ownerId` / `createdAt` cannot change after creation; `createdAt == request.time` on create and `updatedAt == request.time` on create/update.
4. **Admin-Gated Catalog & Analytics Reads**: `books_catalog` is readable by readers without PII and writable exclusively by verified admins (`nooralam35@gmail.com` with `email_verified == true` or `/admins/{uid}`). `analytics_events` can be created by verified signed-in users for their own `userId` and read only by verified admins.
5. **Strict Key & Size Discipline**: Every collection enforces `keys().hasAll(...)` and `keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update, bounded strings/arrays, and valid ID regex `^[a-zA-Z0-9_\\-]+$`.

## 2. Dirty Dozen Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated Write**: Create `/users/u1` without `request.auth`.
2. **Unverified Email Write**: Create `/users/u1` where `email_verified: false`.
3. **Cross-User Spoof**: User `u1` attempts `get` or `create` on `/users/u2/progress/b1`.
4. **Ghost / Shadow Field**: User `u1` creates `/users/u1` with extra field `isAdmin: true`.
5. **Blanket User List Scraping**: User `u1` attempts `list` on `/users` or `/analytics_events`.
6. **ID Poisoning**: Write `/books_catalog/` with 300-char ID or invalid characters `../etc`.
7. **Timestamp Forgery**: Create `/users/u1` with backdated `createdAt` instead of `serverTimestamp()`.
8. **Immutable Owner Mutation**: Update `/users/u1/progress/b1` changing `ownerId` to `u2`.
9. **Non-Admin Catalog Write**: Standard user `u1` attempts to create/update/delete `/books_catalog/book1`.
10. **Email Spoofing Attack**: Request claiming admin email with `email_verified: false` attempting `/books_catalog` write.
11. **Array Exhaustion**: Write `paragraphs` array with > 150 entries in `/users/u1/translations/t1`.
12. **Type Poisoning**: Update `/users/u1/progress/b1` setting `voicePitch: "invalid-string"` instead of number.
