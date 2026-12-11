import type { ScanBox, ScanMatch, ScanPolygon } from "./banknote-scan";

function paddedBounds(boxes: ScanBox[]) {
  if (!boxes.length || boxes.some((box) =>
    ![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite) || box.x1 <= box.x0 || box.y1 <= box.y0
  )) {
    throw new Error("No readable code box to save.");
  }
  return {
    x: Math.floor(Math.min(...boxes.map((box) => box.x0))) - 2,
    y: Math.floor(Math.min(...boxes.map((box) => box.y0))) - 2,
    right: Math.ceil(Math.max(...boxes.map((box) => box.x1))) + 2,
    bottom: Math.ceil(Math.max(...boxes.map((box) => box.y1))) + 2,
  };
}

export function photoCropBounds(width: number, height: number, boxes: ScanBox[]) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("No readable code box to save.");
  }
  const padded = paddedBounds(boxes);
  const x = Math.max(0, padded.x);
  const y = Math.max(0, padded.y);
  const right = Math.min(width, padded.right);
  const bottom = Math.min(height, padded.bottom);
  if (right <= x || bottom <= y) throw new Error("Code box is outside the captured image.");
  return { x, y, width: right - x, height: bottom - y };
}

function textAxes([topLeft, topRight, bottomRight, bottomLeft]: ScanPolygon) {
  return {
    across: [
      topRight[0] - topLeft[0] + bottomRight[0] - bottomLeft[0],
      topRight[1] - topLeft[1] + bottomRight[1] - bottomLeft[1],
    ] as const,
    down: [
      bottomLeft[0] - topLeft[0] + bottomRight[0] - topRight[0],
      bottomLeft[1] - topLeft[1] + bottomRight[1] - topRight[1],
    ] as const,
  };
}

function straightenBoxes(polygons: ScanPolygon[]) {
  // PaddleOCR orders the corners from top left and rotates tall lines counterclockwise before recognition.
  // For a split line, use the widest fragment as the baseline, even if an individual glyph is tall.
  const [basis] = polygons.map(textAxes).sort((a, b) => Math.hypot(...b.across) - Math.hypot(...a.across));
  const axis = polygons.length === 1 && Math.hypot(...basis.down) >= 1.5 * Math.hypot(...basis.across)
    ? basis.down : basis.across;
  const angle = -Math.atan2(axis[1], axis[0]);
  if (Math.abs(angle) < Math.PI / 360) return null;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const boxes = polygons.map((polygon) => {
    const x = polygon.map(([px, py]) => px * cos - py * sin);
    const y = polygon.map(([px, py]) => px * sin + py * cos);
    return { x0: Math.min(...x), y0: Math.min(...y), x1: Math.max(...x), y1: Math.max(...y) };
  });
  const { x, y, right, bottom } = paddedBounds(boxes);
  return { angle, boxes, crop: { x, y, width: right - x, height: bottom - y } };
}

export function cropScanPhoto(source: CanvasImageSource, width: number, height: number, match: ScanMatch) {
  const { polygons, ...scan } = match;
  const original = photoCropBounds(width, height, scan.boxes);
  const straightened = polygons && polygons.length === scan.boxes.length && polygons.every((polygon) =>
    polygon.length === 4 && polygon.every((point) => point.length === 2 && point.every(Number.isFinite))
  ) ? straightenBoxes(polygons) : null;
  const crop = straightened?.crop ?? original;
  const boxes = straightened?.boxes ?? scan.boxes;

  const canvas = document.createElement("canvas");
  canvas.width = crop.width;
  canvas.height = crop.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Code crop could not be prepared.");
  if (straightened) {
    context.translate(-crop.x, -crop.y);
    context.rotate(straightened.angle);
    context.drawImage(source, 0, 0, width, height);
  } else {
    context.drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
  }
  return {
    ...scan, width: crop.width, height: crop.height, image: canvas.toDataURL("image/jpeg", 0.9), cropVersion: 1 as const,
    boxes: boxes.map((box) => ({ x0: Math.max(0, box.x0 - crop.x), y0: Math.max(0, box.y0 - crop.y), x1: Math.min(crop.width, box.x1 - crop.x), y1: Math.min(crop.height, box.y1 - crop.y) })),
  };
}
