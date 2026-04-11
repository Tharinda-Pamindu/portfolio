import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyAaeylr3A-18_PZAIDcAC_ay0I1J0s4LWk",
  authDomain: "portfolio-c9e09.firebaseapp.com",
  projectId: "portfolio-c9e09",
  storageBucket: "portfolio-c9e09.firebasestorage.app",
  messagingSenderId: "11123174900",
  appId: "1:11123174900:web:c5544f28947ffbf99c5da1"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
