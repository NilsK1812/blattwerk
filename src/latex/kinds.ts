/** Which files are text, and what the others are. */
export const TEXT = /\.(tex|bib|txt|md|sty|cls|bst|csv|json|jsonl|cfg|def|tikz|log|yml|yaml)$/i
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' }
export const ending = (n: string) => n.split('.').at(-1)!.toLowerCase()
export const OTHER = 'application/octet-stream'
export const mime = (n: string) => MIME[ending(n)] ?? OTHER
