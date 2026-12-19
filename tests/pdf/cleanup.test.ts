import { beforeEach, describe, expect, test, vi } from "vitest";

const getDocumentProxyMock = vi.fn();

vi.mock("unpdf", () => ({
  getDocumentProxy: getDocumentProxyMock,
}));

describe("extractPdfText - resource cleanup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("releases page and document resources when extraction fails mid-document", async () => {
    const pageCleanup = vi.fn(() => true);
    const docCleanup = vi.fn(async () => {});
    const loadingTaskDestroy = vi.fn(async () => {});

    getDocumentProxyMock.mockResolvedValue({
      numPages: 2,
      getPage: vi
        .fn()
        .mockResolvedValueOnce({
          getViewport: () => ({ width: 612, height: 792 }),
          getTextContent: async () => ({
            items: [
              {
                str: "Page 1 text",
                transform: [10, 0, 0, 10, 50, 700],
                width: 60,
                height: 10,
                dir: "ltr",
                hasEOL: false,
              },
            ],
            styles: {},
          }),
          cleanup: pageCleanup,
        })
        .mockResolvedValueOnce({
          getViewport: () => ({ width: 612, height: 792 }),
          getTextContent: async () => {
            throw new Error("Stream decode failure");
          },
          cleanup: pageCleanup,
        }),
      cleanup: docCleanup,
      loadingTask: {
        destroy: loadingTaskDestroy,
      },
    });

    const { extractPdfText } = await import("../../src/server/pdf");
    const sampleHeader = new TextEncoder().encode("%PDF-1.4\n...");

    await expect(extractPdfText(sampleHeader)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "CORRUPT_PDF",
    });

    expect(pageCleanup).toHaveBeenCalledTimes(2);
    expect(docCleanup).toHaveBeenCalledTimes(1);
    expect(loadingTaskDestroy).toHaveBeenCalledTimes(1);
  });

  test("releases document resources when page count exceeds limit", async () => {
    const docCleanup = vi.fn(async () => {});
    const loadingTaskDestroy = vi.fn(async () => {});
    const getPage = vi.fn();

    getDocumentProxyMock.mockResolvedValue({
      numPages: 11,
      getPage,
      cleanup: docCleanup,
      loadingTask: {
        destroy: loadingTaskDestroy,
      },
    });

    const { extractPdfText } = await import("../../src/server/pdf");
    const sampleHeader = new TextEncoder().encode("%PDF-1.4\n...");

    await expect(extractPdfText(sampleHeader)).rejects.toMatchObject({
      name: "PdfExtractionError",
      code: "DOCUMENT_TOO_COMPLEX",
    });

    expect(getPage).not.toHaveBeenCalled();
    expect(docCleanup).toHaveBeenCalledTimes(1);
    expect(loadingTaskDestroy).toHaveBeenCalledTimes(1);
  });
});
