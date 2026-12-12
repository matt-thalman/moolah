const FORBIDDEN_FILE =
  /(^|\/)\.env(\.|$)|\.(db|db-\w+|sqlite\d?|ftbackup|csv|ofx|qfx|qif|xlsx?|pdf|log)$/i;

const SECRET_PATTERNS: [name: string, pattern: RegExp][] = [
  ['Plaid access token', /\baccess-(?:sandbox|development|production)-[0-9a-f]{8}-[0-9a-f-]{27}/i],
  ['Plaid public token', /\bpublic-(?:sandbox|development|production)-[0-9a-f]{8}-[0-9a-f-]{27}/i],
  ['Plaid secret', /(?:plaid|secret)[\w"' ]{0,20}[:=]\s*["']?[0-9a-f]{30}\b/i],
  ['Finance Tracker recovery key', /\bFTKEY(?:-[A-Z2-7]{4}){14}\b/],
  ['SimpleFIN access URL', /https:\/\/[^\s:/@]+:[^\s@]+@[\w.-]*simplefin\.org/i],
];

export function isForbiddenFile(path: string): boolean {
  return FORBIDDEN_FILE.test(path);
}

/** Describes each secret by type and line, without repeating its value. */
export function findSecrets(content: string): string[] {
  return content
    .split('\n')
    .flatMap((line, index) =>
      SECRET_PATTERNS.filter(([, pattern]) => pattern.test(line)).map(
        ([name]) => `line ${index + 1}: ${name}`,
      ),
    );
}
