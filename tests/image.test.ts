import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IMAGE_READ_ERROR_MESSAGE,
  downsizeImageToJpegDataUrl,
  isHeicLikeFile,
} from '../src/lib/image';

const originalCreateImageBitmap = (globalThis as Record<string, unknown>).createImageBitmap;
const originalDocument = (globalThis as Record<string, unknown>).document;
const originalImage = (globalThis as Record<string, unknown>).Image;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

function installMockCanvas(expectedDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==') {
  const fillRect = vi.fn();
  const drawImage = vi.fn();
  const toDataURL = vi.fn(() => expectedDataUrl);

  const mockCanvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ({
      fillStyle: '',
      fillRect,
      drawImage,
    })),
    toDataURL,
  };

  (globalThis as Record<string, unknown>).document = {
    createElement: vi.fn(() => mockCanvas),
  };

  return { mockCanvas, fillRect, drawImage, toDataURL };
}

afterEach(() => {
  (globalThis as Record<string, unknown>).createImageBitmap = originalCreateImageBitmap;
  (globalThis as Record<string, unknown>).document = originalDocument;
  (globalThis as Record<string, unknown>).Image = originalImage;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  vi.restoreAllMocks();
});

describe('image decoding and JPEG downsizing', () => {
  it('detects HEIC/HEIF by MIME type or file extension', () => {
    expect(isHeicLikeFile(new Blob([], { type: 'image/heic' }))).toBe(true);
    expect(isHeicLikeFile(new Blob([], { type: 'image/HEIF' }))).toBe(true);
    expect(isHeicLikeFile(Object.assign(new Blob([], { type: '' }), { name: 'IMG_001.HEIC' }))).toBe(
      true,
    );
    expect(isHeicLikeFile(Object.assign(new Blob([], { type: '' }), { name: 'photo.heif' }))).toBe(
      true,
    );
    expect(
      isHeicLikeFile(Object.assign(new Blob([], { type: 'image/jpeg' }), { name: 'photo.jpg' })),
    ).toBe(false);
  });

  it('prefers createImageBitmap, resizes down to max 1024px on white canvas, and outputs JPEG', async () => {
    const { mockCanvas, fillRect, drawImage, toDataURL } = installMockCanvas();
    const close = vi.fn();

    (globalThis as Record<string, unknown>).createImageBitmap = vi.fn(async () => ({
      width: 2048,
      height: 1024,
      close,
    }));

    const tinyBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
    const dataUrl = await downsizeImageToJpegDataUrl(tinyBlob);

    expect(dataUrl).toBe('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    expect(mockCanvas.width).toBe(1024);
    expect(mockCanvas.height).toBe(512);
    expect(fillRect).toHaveBeenCalledWith(0, 0, 1024, 512);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.82);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('falls back to URL.createObjectURL + Image and revokes object URL', async () => {
    const { mockCanvas, toDataURL } = installMockCanvas();

    (globalThis as Record<string, unknown>).createImageBitmap = vi.fn(async () => {
      throw new Error('bitmap decode failed');
    });

    const createObjectURL = vi.fn(() => 'blob:mock-image-url');
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    class MockImage {
      naturalWidth = 600;
      naturalHeight = 800;
      width = 600;
      height = 800;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      set src(_value: string) {
        queueMicrotask(() => {
          this.onload?.();
        });
      }
    }
    (globalThis as Record<string, unknown>).Image = MockImage;

    const tinyBlob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const dataUrl = await downsizeImageToJpegDataUrl(tinyBlob);

    expect(dataUrl).toBe('data:image/jpeg;base64,/9j/4AAQSkZJRg==');
    expect(mockCanvas.width).toBe(600);
    expect(mockCanvas.height).toBe(800);
    expect(toDataURL).toHaveBeenCalledWith('image/jpeg', 0.82);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-image-url');
  });

  it('throws friendly error when decoding fails on unreadable image', async () => {
    (globalThis as Record<string, unknown>).createImageBitmap = vi.fn(async () => {
      throw new Error('fail');
    });
    URL.createObjectURL = vi.fn(() => 'blob:broken');
    const revokeObjectURL = vi.fn();
    URL.revokeObjectURL = revokeObjectURL;

    class BrokenImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      set src(_value: string) {
        queueMicrotask(() => {
          this.onerror?.();
        });
      }
    }
    (globalThis as Record<string, unknown>).Image = BrokenImage;

    const badBlob = new Blob([new Uint8Array([0, 1, 2])], { type: 'image/jpeg' });
    await expect(downsizeImageToJpegDataUrl(badBlob)).rejects.toThrow(IMAGE_READ_ERROR_MESSAGE);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:broken');
  });
});
