// Import the functions you need from the SDKs you need
import { getApp, getApps, initializeApp } from "firebase/app";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
export const firebaseConfig = {
  apiKey: "AIzaSyAK22PvGckaQ2iHk17DUkApl1le0f0rUro",
  authDomain: "ageless-citizen-nm2sj.firebaseapp.com",
  projectId: "ageless-citizen-nm2sj",
  storageBucket: "ageless-citizen-nm2sj.firebasestorage.app",
  messagingSenderId: "4455169575",
  appId: "1:4455169575:web:6020c31f2a61146b441802"
};

// Initialize Firebase
export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export default app;
