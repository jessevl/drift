/**
 * @file saveFile.ts
 * @description Saves a Blob or text the browser built (an import report, an XLSX workbook) through a temporary download link.
 * Used by: the import wizard (error report) and the XLSX export.
 */

/** Starts a download of `data` under `name`. */
export function saveFile(name: string, data: Blob | string, type = 'text/plain;charset=utf-8'): void {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  // The browser has taken the blob by the time a task later; revoking right away can cancel the save in Safari.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
