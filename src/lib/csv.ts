export type CsvRecord = {
  /** 1-based line where the record starts (a quoted cell may span several lines). */
  line: number;
  cells: string[];
};

/**
 * Minimal RFC 4180 parser: quoted cells, "" escapes, commas/newlines inside quotes,
 * CRLF/LF/CR line endings and a UTF-8 BOM (Excel's "CSV UTF-8"). Blank lines are skipped.
 * Throws on an unterminated quote.
 */
export function parseCsv(input: string): CsvRecord[] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let inQuotes = false;
  let atCellStart = true;
  let line = 1;
  let recordLine = 1;

  const endCell = () => {
    cells.push(cell);
    cell = "";
    atCellStart = true;
  };
  const endRecord = () => {
    endCell();
    if (cells.some((c) => c.trim() !== "")) records.push({ line: recordLine, cells });
    cells = [];
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (c === "\n") line++;
        cell += c;
      }
    } else if (c === '"' && atCellStart) {
      inQuotes = true;
      atCellStart = false;
    } else if (c === ",") {
      endCell();
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      cell += c;
      atCellStart = false;
    }
  }
  if (inQuotes) throw new Error(`Unterminated quoted cell starting near line ${recordLine}`);
  if (cell !== "" || cells.length > 0) endRecord();
  return records;
}
