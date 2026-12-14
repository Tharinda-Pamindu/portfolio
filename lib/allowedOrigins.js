// Only our own pages may call the API functions. A header is trivially forged, so this is not real
// protection on its own — it stops the endpoints being used from other sites, and for the admin
// session endpoint it is one of the layers (with SameSite=Strict and a custom header) against CSRF.
export const ALLOWED_ORIGINS = [
  'https://tharinda-wickramasinghe.me',
  'https://www.tharinda-wickramasinghe.me',
  'http://localhost:5173',
  'http://localhost:3000',
];
