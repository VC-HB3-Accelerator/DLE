/**
 * Валидация ИНН (контрольные суммы ФНС).
 */

function isValidInn(raw) {
  const s = String(raw || '').replace(/\D/g, '');
  if (s.length !== 10 && s.length !== 12) return false;
  const d = (i) => Number(s[i]);
  const w10 = [2, 4, 10, 3, 5, 9, 4, 6, 8];
  const w11 = [7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
  const w12 = [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8];
  if (s.length === 10) {
    return (w10.reduce((sum, w, i) => sum + w * d(i), 0) % 11) % 10 === d(9);
  }
  const c11 = (w11.reduce((sum, w, i) => sum + w * d(i), 0) % 11) % 10;
  const c12 = (w12.reduce((sum, w, i) => sum + w * d(i), 0) % 11) % 10;
  return c11 === d(10) && c12 === d(11);
}

module.exports = {
  isValidInn,
};
