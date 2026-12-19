export const env = key => String(globalThis.Netlify?.env?.get?.(key) || process.env[key] || "").trim();
