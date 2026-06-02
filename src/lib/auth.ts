export function getAllowedEmails(): string[] {
  return (process.env.NEXT_PUBLIC_ALLOWED_EMAILS || "")
    .split(",")
    .map((mail) => mail.trim().toLowerCase())
    .filter(Boolean);
}

export function isEmailAllowed(email?: string | null): boolean {
  const allowed = getAllowedEmails();
  if (!email) return false;
  if (allowed.length === 0) return true; // ローカル開発を止めない。Firestore rules 側で本番制限する。
  return allowed.includes(email.toLowerCase());
}
