/** Vite's `?raw` import: the file's text (used to check stylesheet rules in tests). */
declare module '*?raw' {
  const text: string;
  export default text;
}
