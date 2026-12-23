const board = document.getElementById('board');
const status = document.getElementById('status');
let lights = [], moves = 0;
function flip(index) {
  const r = Math.floor(index / 3), c = index % 3;
  for (const [y, x] of [[r,c],[r-1,c],[r+1,c],[r,c-1],[r,c+1]]) if (y >= 0 && y < 3 && x >= 0 && x < 3) lights[y * 3 + x] = !lights[y * 3 + x];
}
function render() {
  [...board.children].forEach((button, i) => {
    button.classList.toggle('on', lights[i]);
    button.setAttribute('aria-pressed', String(lights[i]));
    button.disabled = lights.every(Boolean);
  });
  status.textContent = lights.every(Boolean) ? `通关！共 ${moves} 步。` : `已走 ${moves} 步`;
}
function reset() {
  lights = Array(9).fill(true); moves = 0;
  for (const i of [0,4,7]) flip(i);
  render();
}
for (let i = 0; i < 9; i++) {
  const button = document.createElement('button'); button.className = 'cell'; button.setAttribute('aria-label', `信号灯 ${i+1}`);
  button.addEventListener('click', () => { flip(i); moves++; render(); }); board.append(button);
}
document.getElementById('reset').addEventListener('click', reset);
reset();
