import type {
  MedicationFieldName,
  MedicationTableCell,
  MedicationTableColumn,
  MedicationTableExtractionResult,
  MedicationTableRow,
  PdfBoundingBox,
  PdfExtractedPage,
  PdfExtractionResult,
  PdfLine,
  PdfSection,
  PdfTextItem,
} from "./types";

const REQUIRED_FIELDS: readonly MedicationFieldName[] = [
  "medication",
  "dosage",
  "frequency",
  "duration",
];

const HEADER_MATCHERS: Record<MedicationFieldName, RegExp> = {
  medication: /^(?:medication(?:\s+name)?|drug|medicine):?$/i,
  dosage: /^(?:dosage|dose|strength):?$/i,
  frequency: /^(?:frequency|directions|schedule|sig):?$/i,
  duration: /^(?:duration|supply|course):?$/i,
};

const OVERLAP_TOLERANCE_PT = 1.0;
const HEADER_LEFT_TOLERANCE_PT = 12.0;

function nonSpaceItems(line: PdfLine): PdfTextItem[] {
  return line.items.filter((item) => item.str.trim().length > 0);
}

function matchHeaderField(text: string): MedicationFieldName | null {
  const normalized = text.trim().replace(/\s+/g, " ");
  for (const field of REQUIRED_FIELDS) {
    if (HEADER_MATCHERS[field].test(normalized)) {
      return field;
    }
  }
  return null;
}

function detectHeaderColumns(line: PdfLine): MedicationTableColumn[] | null {
  const items = nonSpaceItems(line);
  if (items.length < REQUIRED_FIELDS.length) {
    return null;
  }

  const matched = new Map<MedicationFieldName, MedicationTableColumn>();
  for (const item of items) {
    const field = matchHeaderField(item.str);
    if (!field || matched.has(field)) {
      continue;
    }
    matched.set(field, {
      field,
      headerText: item.str.trim(),
      x: item.x,
      y: item.y,
      width: item.width,
      height: item.height,
    });
  }

  if (matched.size !== REQUIRED_FIELDS.length) {
    return null;
  }

  return [...matched.values()].sort((a, b) => a.x - b.x);
}

function assignItemToColumn(
  item: PdfTextItem,
  columns: MedicationTableColumn[],
): { field: MedicationFieldName; aligned: boolean } {
  // Left-aligned table cells start near their column header X position.
  for (let i = columns.length - 1; i >= 0; i--) {
    if (item.x >= columns[i].x - HEADER_LEFT_TOLERANCE_PT) {
      return { field: columns[i].field, aligned: true };
    }
  }

  // Fallback to nearest column start and mark alignment as uncertain.
  let nearest = columns[0];
  let minDistance = Math.abs(item.x - nearest.x);
  for (let i = 1; i < columns.length; i++) {
    const dist = Math.abs(item.x - columns[i].x);
    if (dist < minDistance) {
      minDistance = dist;
      nearest = columns[i];
    }
  }
  return {
    field: nearest.field,
    aligned: minDistance <= HEADER_LEFT_TOLERANCE_PT,
  };
}

function computeBounds(items: PdfTextItem[]): PdfBoundingBox | null {
  if (items.length === 0) {
    return null;
  }
  const minX = Math.min(...items.map((item) => item.x));
  const minY = Math.min(...items.map((item) => item.y));
  const maxX = Math.max(...items.map((item) => item.x + item.width));
  const maxY = Math.max(...items.map((item) => item.y + item.height));
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

function appendCellText(existing: string | null, addition: string): string {
  if (existing === null) {
    return addition;
  }
  if (/\s$/.test(existing) || /^\s/.test(addition)) {
    return existing + addition;
  }
  return `${existing} ${addition}`;
}

function joinCellLineItems(items: PdfTextItem[]): string {
  return items.map((item) => item.str).join(" ");
}

function addAmbiguity(cell: MedicationTableCell, reason: string): void {
  cell.ambiguous = true;
  if (!cell.ambiguityReason) {
    cell.ambiguityReason = reason;
  } else if (!cell.ambiguityReason.includes(reason)) {
    cell.ambiguityReason = `${cell.ambiguityReason}; ${reason}`;
  }
}

function createEmptyCells(pageNumber: number): Record<MedicationFieldName, MedicationTableCell> {
  return {
    medication: {
      field: "medication",
      text: null,
      pageNumber,
      bounds: null,
      items: [],
      ambiguous: false,
      ambiguityReason: null,
    },
    dosage: {
      field: "dosage",
      text: null,
      pageNumber,
      bounds: null,
      items: [],
      ambiguous: false,
      ambiguityReason: null,
    },
    frequency: {
      field: "frequency",
      text: null,
      pageNumber,
      bounds: null,
      items: [],
      ambiguous: false,
      ambiguityReason: null,
    },
    duration: {
      field: "duration",
      text: null,
      pageNumber,
      bounds: null,
      items: [],
      ambiguous: false,
      ambiguityReason: null,
    },
  };
}

interface ActiveRowState {
  rowId: string;
  pageNumber: number;
  pages: number[];
  y: number;
  lastLineY: number;
  lastLinePage: number;
  lastLineFontSize: number;
  rawLines: string[];
  cells: Record<MedicationFieldName, MedicationTableCell>;
}

function finalizeRow(state: ActiveRowState): MedicationTableRow {
  const cells = state.cells;
  for (const field of REQUIRED_FIELDS) {
    const cell = cells[field];
    cell.bounds = computeBounds(cell.items);
  }
  const ambiguous = REQUIRED_FIELDS.some((field) => cells[field].ambiguous);
  return {
    rowId: state.rowId,
    pageNumber: state.pageNumber,
    pages: state.pages,
    y: state.y,
    rawText: state.rawLines.join("\n"),
    cells,
    ambiguous,
  };
}

function buildPageMap(extraction?: PdfExtractionResult): Map<number, PdfExtractedPage> {
  const map = new Map<number, PdfExtractedPage>();
  if (!extraction) {
    return map;
  }
  for (const page of extraction.pages) {
    map.set(page.pageNumber, page);
  }
  return map;
}

/**
 * Extracts medication table rows from the detected Discharge Medications
 * section using column header positions, X/Y alignment, wrapped-row geometry,
 * and conservative overlap/clipping ambiguity checks.
 */
export function extractMedicationTable(
  sections: PdfSection[],
  extraction?: PdfExtractionResult,
): MedicationTableExtractionResult {
  const medSection = sections.find(
    (section) => section.kind === "discharge_medications",
  );
  if (!medSection || medSection.lines.length === 0) {
    return { columns: [], rows: [], warnings: [] };
  }

  const pageMap = buildPageMap(extraction);
  let columns: MedicationTableColumn[] | null = null;
  let headerLineIndex = -1;

  for (let i = 0; i < medSection.lines.length; i++) {
    const detected = detectHeaderColumns(medSection.lines[i]);
    if (detected) {
      columns = detected;
      headerLineIndex = i;
      break;
    }
  }

  if (!columns) {
    return {
      columns: [],
      rows: [],
      warnings: ["Medication table headers were not detected."],
    };
  }

  const initialColumns = columns;
  let activeColumns = initialColumns;
  const rows: MedicationTableRow[] = [];
  const pageRowCounts = new Map<number, number>();
  const warnings: string[] = [];
  let currentRow: ActiveRowState | null = null;

  for (let i = headerLineIndex + 1; i < medSection.lines.length; i++) {
    const line = medSection.lines[i];
    const items = nonSpaceItems(line);
    if (items.length === 0) {
      continue;
    }

    // Skip repeated column headers if the table continues onto a subsequent page.
    const repeatedHeader = detectHeaderColumns(line);
    if (repeatedHeader) {
      activeColumns = repeatedHeader;
      continue;
    }

    const lineByField = new Map<
      MedicationFieldName,
      { items: PdfTextItem[]; unaligned: boolean }
    >();
    for (const item of items) {
      const { field, aligned } = assignItemToColumn(item, activeColumns);
      const entry = lineByField.get(field) ?? { items: [], unaligned: false };
      entry.items.push(item);
      if (!aligned) {
        entry.unaligned = true;
      }
      lineByField.set(field, entry);
    }

    const hasMedicationItem = lineByField.has("medication");
    const hasOtherColumns =
      lineByField.has("dosage") ||
      lineByField.has("frequency") ||
      lineByField.has("duration");

    let isContinuation = false;
    if (currentRow) {
      const fontSize = Math.max(currentRow.lastLineFontSize, line.fontSize, 8);
      const verticalGap = currentRow.lastLineY - line.y;
      const withinSamePageWrap =
        line.pageNumber === currentRow.lastLinePage &&
        verticalGap >= 0 &&
        verticalGap <= Math.max(fontSize * 3, 30);

      if (
        !hasMedicationItem &&
        hasOtherColumns &&
        (withinSamePageWrap || line.pageNumber !== currentRow.lastLinePage)
      ) {
        isContinuation = true;
      } else if (
        hasMedicationItem &&
        !hasOtherColumns &&
        line.pageNumber === currentRow.lastLinePage
      ) {
        isContinuation = verticalGap >= 0 && verticalGap <= fontSize * 1.6;
      }
    }

    if (!isContinuation) {
      if (currentRow) {
        rows.push(finalizeRow(currentRow));
      }
      const nextCount = (pageRowCounts.get(line.pageNumber) ?? 0) + 1;
      pageRowCounts.set(line.pageNumber, nextCount);
      currentRow = {
        rowId: `p${line.pageNumber}-r${nextCount}`,
        pageNumber: line.pageNumber,
        pages: [line.pageNumber],
        y: line.y,
        lastLineY: line.y,
        lastLinePage: line.pageNumber,
        lastLineFontSize: line.fontSize,
        rawLines: [],
        cells: createEmptyCells(line.pageNumber),
      };
    } else if (currentRow) {
      currentRow.lastLineY = line.y;
      currentRow.lastLinePage = line.pageNumber;
      currentRow.lastLineFontSize = line.fontSize;
      if (!currentRow.pages.includes(line.pageNumber)) {
        currentRow.pages.push(line.pageNumber);
      }
    }

    if (!currentRow) {
      continue;
    }

    currentRow.rawLines.push(line.text);

    for (const [field, bucket] of lineByField) {
      const cell = currentRow.cells[field];
      const segmentText = joinCellLineItems(bucket.items);
      cell.text = appendCellText(cell.text, segmentText);
      cell.items.push(...bucket.items);

      if (bucket.unaligned) {
        addAmbiguity(cell, `Text alignment outside ${field} column boundary`);
      }

      const pageInfo = pageMap.get(line.pageNumber);
      if (pageInfo) {
        const maxRight = Math.max(
          ...bucket.items.map((item) => item.x + item.width),
        );
        if (maxRight > pageInfo.width) {
          addAmbiguity(cell, "Cell text extends past right page boundary");
        }
      }
    }

    // Check column-boundary crossings and direct horizontal overlaps on this line.
    for (let colIdx = 0; colIdx < activeColumns.length - 1; colIdx++) {
      const col = activeColumns[colIdx];
      const nextCol = activeColumns[colIdx + 1];
      const bucket = lineByField.get(col.field);
      if (!bucket) {
        continue;
      }

      const itemMaxRight = Math.max(
        ...bucket.items.map((item) => item.x + item.width),
      );
      const crossesNextColumn = itemMaxRight > nextCol.x - OVERLAP_TOLERANCE_PT;

      const nextBucket = lineByField.get(nextCol.field);
      const nextMinLeft = nextBucket
        ? Math.min(...nextBucket.items.map((item) => item.x))
        : null;
      const overlapsNextCell =
        nextMinLeft !== null &&
        itemMaxRight > nextMinLeft - OVERLAP_TOLERANCE_PT;

      if (crossesNextColumn || overlapsNextCell) {
        addAmbiguity(
          currentRow.cells[col.field],
          `Text extends across ${nextCol.field} column boundary`,
        );
        if (nextBucket && overlapsNextCell) {
          addAmbiguity(
            currentRow.cells[nextCol.field],
            `Overlapped by adjacent ${col.field} column text`,
          );
        }
      }
    }
  }

  if (currentRow) {
    rows.push(finalizeRow(currentRow));
  }

  for (const row of rows) {
    if (row.ambiguous) {
      const flagged = REQUIRED_FIELDS.filter(
        (field) => row.cells[field].ambiguous,
      );
      warnings.push(
        `Ambiguous cell boundaries detected in row ${row.rowId} (${flagged.join(", ")})`,
      );
    }
  }

  return {
    columns: initialColumns,
    rows,
    warnings,
  };
}
