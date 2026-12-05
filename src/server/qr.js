import QRCode from 'qrcode';

// The link a second player opens to join a room, e.g. https://example.com/?join=K7QF
export function joinUrl(base, code) {
  return `${base.replace(/\/+$/, '')}/?join=${code}`;
}

// A QR code is just a URL (or any text) drawn as a picture. We return SVG markup:
// it stays sharp at any size and is plain text, so no image files are involved.
export function qrSvg(text) {
  return QRCode.toString(text, { type: 'svg', margin: 1 });
}
