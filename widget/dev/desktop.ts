// Browser preview and demo page only: a Windows 11 style taskbar behind the widget.
const svg = (body: string, box = 24) => `<svg viewBox="0 0 ${box} ${box}" width="24" height="24">${body}</svg>`;
const line = (body: string, size = 16) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const START = svg('<path fill="#0a7ad8" d="M2 2h9.5v9.5H2zM12.5 2H22v9.5h-9.5zM2 12.5h9.5V22H2zM12.5 12.5H22V22h-9.5z"/>');
const FOLDER = svg('<path fill="#e8a317" d="M2 5.5A1.5 1.5 0 0 1 3.500 4h5l2 2h10A1.500 1.500 0 0 1 22 7.500V10H2z"/><path fill="#ffcf4d" d="M2 9h20v9.500a1.500 1.500 0 0 1-1.500 1.500h-17A1.500 1.500 0 0 1 2 18.500z"/>');
const TERMINAL = svg('<rect x="2" y="3" width="20" height="18" rx="3" fill="#2b2b2b"/><path d="m6 8 4 4-4 4M12 16h6" stroke="#fff" stroke-width="1.800" fill="none" stroke-linecap="round" stroke-linejoin="round"/>');
const PULSE = '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>';

export function addDesktop() {
  const bar = document.createElement('div');
  bar.className = 'taskbar';
  bar.innerHTML = `<div class="tb-mid">${START}<span class="tb-search">${line('<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>')}Search</span>${FOLDER}${TERMINAL}</div>
    <div class="tb-tray">${line('<path d="m6 15 6-6 6 6"/>')}<i class="tb-pulse">${line(PULSE, 12)}</i>
      ${line('<path d="M5 12.500a10 10 0 0 1 14 0M8.500 16a5 5 0 0 1 7 0M12 19.500h.01M2 9a14 14 0 0 1 20 0"/>')}${line('<path d="M11 5 6 9H3v6h3l5 4zM15.500 8.500a5 5 0 0 1 0 7M18.500 6a9 9 0 0 1 0 12"/>')}
      <span class="tb-clock"></span></div>`;
  document.body.append(bar);
  const now = new Date();
  bar.querySelector('.tb-clock')!.innerHTML = `${now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}<br>${now.toLocaleDateString('en-US')}`;
}
