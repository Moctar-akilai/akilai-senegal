// Accord d'un nom après un nombre : « 1 plat », « 3 plats », « 0 plat ».
// Pluriel irrégulier en troisième argument (« 2 travaux »).
export function nombreEt(n: number, singulier: string, pluriel = `${singulier}s`): string {
  return `${n} ${Math.abs(n) >= 2 ? pluriel : singulier}`;
}
