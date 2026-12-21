// Shared by the guarded file reader and the editor. Delimited text also has an editable raw view.
export function previewKind(path: string) {
  if (/\.pdf$/i.test(path)) return 'pdf';
  if (/\.docx$/i.test(path)) return 'docx';
  if (/\.(xlsx?|xlsm|xlsb|ods)$/i.test(path)) return 'workbook';
  if (/\.(csv|tsv)$/i.test(path)) return 'delimited';
  return null;
}
