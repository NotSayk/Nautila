import { describe, expect, it } from "vitest";
import { cleanCrop, cropPixels, outputType, rotatedSize } from "./imageEdit";

describe("retouche d'image", () => {
  it("garde la zone de rognage dans l'image, avec une taille minimale", () => {
    expect(cleanCrop({ x: -0.2, y: 0.5, width: 2, height: 0 })).toEqual({ x: 0, y: 0.5, width: 1, height: 0.02 });
    const edge = cleanCrop({ x: 1, y: 1, width: 0.5, height: 0.5 });
    expect(edge.x + edge.width).toBeCloseTo(1);
    expect(edge.width).toBeCloseTo(0.02);
  });

  it("convertit la zone en pixels, sans sortir de l'image", () => {
    expect(cropPixels({ x: 0.1, y: 0.25, width: 0.5, height: 0.5 }, 1000, 400)).toEqual({ sx: 100, sy: 100, sw: 500, sh: 200 });
    const tiny = cropPixels({ x: 0.999, y: 0, width: 0.5, height: 1 }, 10, 10);
    expect(tiny.sx + tiny.sw).toBeLessThanOrEqual(10);
    expect(tiny.sw).toBeGreaterThanOrEqual(1);
  });

  it("échange largeur et hauteur après un quart de tour", () => {
    expect(rotatedSize(1060, 300)).toEqual({ width: 300, height: 1060 });
  });

  it("garde le JPEG, passe le reste en PNG", () => {
    expect(outputType("data:image/jpeg;base64,xx")).toBe("image/jpeg");
    expect(outputType("data:image/jpg;base64,xx")).toBe("image/jpeg");
    expect(outputType("data:image/png;base64,xx")).toBe("image/png");
    expect(outputType("blob:http://x/1")).toBe("image/png");
  });
});
