export interface CompressedImageResult {
  dataUrl: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
  mimeType: string;
}

export interface CompressedBannerBlobResult {
  blob: Blob;
  ext: string;
  mimeType: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

export interface CompressProfileImageOptions {
  /** Maximum allowed source file size in bytes (default: 5 MB) */
  maxInputBytes?: number;
  /** Target output dimension in pixels for 1:1 Retina avatar (default: 640px = 8x 80px avatar) */
  maxDimension?: number;
  /** Target maximum compressed output size in bytes (default: 180 KB) */
  targetMaxBytes?: number;
}

export interface CompressBannerImageOptions {
  /** Maximum allowed source file size in bytes (default: 25 MB) */
  maxInputBytes?: number;
  /** Maximum output width in pixels for Retina HD group header (default: 1600px) */
  maxWidth?: number;
  /** Maximum output height in pixels (default: 1200px) */
  maxHeight?: number;
  /** Target maximum compressed output size in bytes (default: 320 KB) */
  targetMaxBytes?: number;
}

const DEFAULT_MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB
const DEFAULT_MAX_DIMENSION = 640; // 640x640 Retina HD avatar
const DEFAULT_TARGET_MAX_BYTES = 180 * 1024; // 180 KB
const DEFAULT_BANNER_MAX_INPUT_BYTES = 25 * 1024 * 1024; // 25 MB source photo
const DEFAULT_BANNER_MAX_OUTPUT_BYTES = 4.5 * 1024 * 1024; // Safely under 5 MB bucket limit
const NEAR_LOSSLESS_QUALITY_STEPS = [0.94, 0.9, 0.85, 0.78] as const;
const IMAGE_EXTENSION_PATTERN = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp)$/i;

function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith("image/")) return true;
  if (!file.type && IMAGE_EXTENSION_PATTERN.test(file.name)) return true;
  return false;
}

function dataUrlToBlob(dataUrl: string, fallbackMime = "image/jpeg"): Blob {
  const [header, base64 = ""] = dataUrl.split(",");
  const mimeMatch = header?.match(/data:([^;]+);/);
  const mime = mimeMatch?.[1] || fallbackMime;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Shared visually-lossless adaptive encoder used by both profile photos and group cover images.
 * Encodes with high-quality WebP first (~35% smaller at identical visual fidelity), falling back to JPEG.
 */
async function encodeCanvasNearLossless(
  canvas: HTMLCanvasElement,
  targetMaxBytes: number,
  maxOutputBytes?: number
): Promise<{ blob: Blob; mimeType: string; ext: string }> {
  const candidateMimes: Array<{ mime: string; ext: string }> = [
    { mime: "image/webp", ext: "webp" },
    { mime: "image/jpeg", ext: "jpg" },
  ];
  const extraFallbackSteps = maxOutputBytes ? [0.72, 0.65] : [];

  let bestBlob: Blob | null = null;
  let bestMime = "image/webp";
  let bestExt = "webp";

  for (const { mime, ext } of candidateMimes) {
    let mimeSupported = false;
    for (const quality of NEAR_LOSSLESS_QUALITY_STEPS) {
      const blob = await canvasToBlob(canvas, mime, quality);
      if (!blob || blob.type !== mime) {
        break;
      }
      mimeSupported = true;
      bestBlob = blob;
      bestMime = mime;
      bestExt = ext;
      if (blob.size <= targetMaxBytes) {
        break;
      }
    }
    if (mimeSupported && bestBlob && maxOutputBytes && bestBlob.size > maxOutputBytes) {
      for (const quality of extraFallbackSteps) {
        const blob = await canvasToBlob(canvas, mime, quality);
        if (!blob || blob.type !== mime) break;
        bestBlob = blob;
        if (blob.size <= maxOutputBytes) break;
      }
    }
    if (mimeSupported && bestBlob) {
      break;
    }
  }

  if (bestBlob) {
    return { blob: bestBlob, mimeType: bestMime, ext: bestExt };
  }

  const fallbackUrl = canvas.toDataURL("image/jpeg", 0.9);
  const fallbackBlob = dataUrlToBlob(fallbackUrl, "image/jpeg");
  return { blob: fallbackBlob, mimeType: "image/jpeg", ext: "jpg" };
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function readFileAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Could not read processed image."));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read image data."));
    reader.readAsDataURL(blob);
  });
}

async function loadImageElement(file: File): Promise<HTMLImageElement> {
  // The hosted image policy permits data URLs for local photos.
  const dataUrl = await readFileAsDataUrl(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);

    img.onerror = () => {
      reject(new Error("The selected file could not be decoded as an image."));
    };

    img.src = dataUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * Multi-step 2x progressive downsampling to avoid aliasing/blurriness
 * when shrinking high-megapixel phone camera photos down to avatar dimensions.
 */
function renderHighQualitySquareCanvas(
  img: HTMLImageElement,
  targetSize: number
): HTMLCanvasElement {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const cropSize = Math.max(1, Math.min(srcW, srcH));
  const cropX = Math.round((srcW - cropSize) / 2);
  const cropY = Math.round((srcH - cropSize) / 2);

  // First stage: extract center square crop
  let currentSize = cropSize;
  let currentCanvas = document.createElement("canvas");
  let currentWidth = currentSize > targetSize * 2 ? Math.round(currentSize / 2) : targetSize;
  currentCanvas.width = currentWidth;
  currentCanvas.height = currentWidth;

  const firstCtx = currentCanvas.getContext("2d");
  if (!firstCtx) {
    return currentCanvas;
  }
  firstCtx.imageSmoothingEnabled = true;
  firstCtx.imageSmoothingQuality = "high";
  firstCtx.drawImage(
    img,
    cropX,
    cropY,
    cropSize,
    cropSize,
    0,
    0,
    currentWidth,
    currentWidth
  );
  currentSize = currentWidth;

  // Progressive 2x halving until we reach targetSize
  while (currentSize > targetSize) {
    const nextSize = Math.max(targetSize, Math.round(currentSize / 2));
    const nextCanvas = document.createElement("canvas");
    nextCanvas.width = nextSize;
    nextCanvas.height = nextSize;
    const nextCtx = nextCanvas.getContext("2d");
    if (!nextCtx) break;
    nextCtx.imageSmoothingEnabled = true;
    nextCtx.imageSmoothingQuality = "high";
    nextCtx.drawImage(currentCanvas, 0, 0, currentSize, currentSize, 0, 0, nextSize, nextSize);
    currentCanvas = nextCanvas;
    currentSize = nextSize;
  }

  return currentCanvas;
}

/**
 * Compresses a user-selected profile image (up to 5 MB) into a crystal-clear,
 * visually lossless Retina avatar Data URL (typically 25 KB – 95 KB).
 */
export async function compressProfileImage(
  file: File,
  options: CompressProfileImageOptions = {}
): Promise<CompressedImageResult> {
  const maxInputBytes = options.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const targetMaxBytes = options.targetMaxBytes ?? DEFAULT_TARGET_MAX_BYTES;

  if (!isSupportedImageFile(file)) {
    throw new Error("Please select a valid image file (JPG, PNG, or WebP).");
  }

  if (file.size > maxInputBytes) {
    throw new Error(
      `Image is ${formatByteSize(file.size)}. Please choose a photo up to ${formatByteSize(maxInputBytes)}.`
    );
  }

  const img = await loadImageElement(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  // Pass through already-compact square images untouched (bit-for-bit lossless)
  if (
    file.size <= 140 * 1024 &&
    srcW === srcH &&
    srcW <= maxDimension &&
    ["image/webp", "image/png", "image/jpeg"].includes(file.type)
  ) {
    const dataUrl = await readFileAsDataUrl(file);
    return {
      dataUrl,
      originalBytes: file.size,
      compressedBytes: file.size,
      width: srcW,
      height: srcH,
      mimeType: file.type,
    };
  }

  const cropSize = Math.max(1, Math.min(srcW, srcH));
  const targetSize = Math.min(maxDimension, cropSize);
  const canvas = renderHighQualitySquareCanvas(img, targetSize);

  // Adaptive near-lossless encoding passes (WebP preferred for transparency + 35% higher efficiency, JPEG fallback)
  const { blob: bestBlob, mimeType: bestMime } = await encodeCanvasNearLossless(canvas, targetMaxBytes);

  const dataUrl = await readFileAsDataUrl(bestBlob);
  return {
    dataUrl,
    originalBytes: file.size,
    compressedBytes: bestBlob.size,
    width: targetSize,
    height: targetSize,
    mimeType: bestMime,
  };
}

/**
 * Multi-step 2x progressive downsampling for aspect-preserving group header / cover banners.
 */
function renderHighQualityBannerCanvas(
  img: HTMLImageElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  let curW = img.naturalWidth || img.width;
  let curH = img.naturalHeight || img.height;

  let currentCanvas = document.createElement("canvas");
  const firstW = curW > targetW * 2 ? Math.round(curW / 2) : targetW;
  const firstH = curH > targetH * 2 ? Math.round(curH / 2) : targetH;
  currentCanvas.width = firstW;
  currentCanvas.height = firstH;

  const firstCtx = currentCanvas.getContext("2d");
  if (!firstCtx) return currentCanvas;
  firstCtx.imageSmoothingEnabled = true;
  firstCtx.imageSmoothingQuality = "high";
  firstCtx.drawImage(img, 0, 0, curW, curH, 0, 0, firstW, firstH);
  curW = firstW;
  curH = firstH;

  while (curW > targetW || curH > targetH) {
    const nextW = Math.max(targetW, Math.round(curW / 2));
    const nextH = Math.max(targetH, Math.round(curH / 2));
    const nextCanvas = document.createElement("canvas");
    nextCanvas.width = nextW;
    nextCanvas.height = nextH;
    const nextCtx = nextCanvas.getContext("2d");
    if (!nextCtx) break;
    nextCtx.imageSmoothingEnabled = true;
    nextCtx.imageSmoothingQuality = "high";
    nextCtx.drawImage(currentCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH);
    currentCanvas = nextCanvas;
    curW = nextW;
    curH = nextH;
  }

  return currentCanvas;
}

/**
 * Compresses a group header / cover picture (up to 25 MB) using the same multi-step 2x progressive
 * downsampling and visually-lossless WebP/JPEG encoding pipeline used for profile pictures.
 */
export async function compressBannerImage(
  file: File,
  options: CompressBannerImageOptions = {}
): Promise<CompressedBannerBlobResult> {
  const maxInputBytes = options.maxInputBytes ?? DEFAULT_BANNER_MAX_INPUT_BYTES;
  const maxWidth = options.maxWidth ?? 1600;
  const maxHeight = options.maxHeight ?? 1200;
  const targetMaxBytes = options.targetMaxBytes ?? 320 * 1024;

  if (!isSupportedImageFile(file)) {
    throw new Error("Please select a valid image file (JPG, PNG, or WebP).");
  }

  if (file.size > maxInputBytes) {
    throw new Error(
      `Image is ${formatByteSize(file.size)}. Please choose a photo up to ${formatByteSize(maxInputBytes)}.`
    );
  }

  const img = await loadImageElement(file);
  const srcW = Math.max(1, img.naturalWidth || img.width);
  const srcH = Math.max(1, img.naturalHeight || img.height);

  // Pass through already-compact images untouched (bit-for-bit lossless)
  if (
    file.size <= 280 * 1024 &&
    srcW <= maxWidth &&
    srcH <= maxHeight &&
    ["image/webp", "image/jpeg", "image/png"].includes(file.type)
  ) {
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    return {
      blob: file,
      ext,
      mimeType: file.type,
      originalBytes: file.size,
      compressedBytes: file.size,
      width: srcW,
      height: srcH,
    };
  }

  const scale = Math.min(1, maxWidth / srcW, maxHeight / srcH);
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const canvas = renderHighQualityBannerCanvas(img, targetW, targetH);

  const { blob: bestBlob, mimeType: bestMime, ext: bestExt } = await encodeCanvasNearLossless(
    canvas,
    targetMaxBytes,
    DEFAULT_BANNER_MAX_OUTPUT_BYTES
  );

  return {
    blob: bestBlob,
    ext: bestExt,
    mimeType: bestMime,
    originalBytes: file.size,
    compressedBytes: bestBlob.size,
    width: targetW,
    height: targetH,
  };
}
