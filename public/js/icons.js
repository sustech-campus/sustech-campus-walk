// Line icons share a 24-unit grid.
const drawings = {
  keyboard:
    '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M8 15h8"/>',
  stick:
    '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><path d="M3 12h2m14 0h2M12 3v2m0 14v2"/>',
  range: '<circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/><path d="M8 16l4-10 4 10-4-2z"/>',
  speed:
    '<path d="M3.6 18a9.6 9.6 0 1 1 16.8 0M5 9l1.2.7M12 4.5V6m7 3-1.2.7"/><path class="needle" d="M12 15V8"/><circle cx="12" cy="15" r="1.4"/>',
  share:
    '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 10.5 15.4 6.5M8.6 13.5l6.8 4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.4 9a2.6 2.6 0 1 1 4.1 2.2C12.4 12 12 12.4 12 13.6M12 17h.01"/>',
  tag: '<path d="M3 4a1 1 0 0 1 1-1h7l10 10a1.5 1.5 0 0 1 0 2l-6 6a1.5 1.5 0 0 1-2 0L3 11Z"/><circle cx="8" cy="8" r="1.4"/>',
  pin: '<path d="M19.3 10c0 5.3-7.3 11-7.3 11S4.7 15.3 4.7 10a7.3 7.3 0 0 1 14.6 0Z"/><circle cx="12" cy="10" r="2.6"/>',
  prev: '<path d="m14 6-6 6 6 6"/>',
  next: '<path d="m10 6 6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
};
export function icon(key) {
  return (
    '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
    drawings[key] +
    '</svg>'
  );
}
