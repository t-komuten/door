export const textKeys = ["summary","education","qualifications","selfPr"] as const;
export type ExportText = Record<typeof textKeys[number], string>;

// 古い保存形に余分な項目や文字列以外の値があっても、出力・保存はこの4項目だけ。
export function exportText(raw: unknown): ExportText {
  const fields = raw && typeof raw==="object" ? raw as Record<string,unknown> : {};
  const value = (key:keyof ExportText) => typeof fields[key]==="string" ? fields[key] : "";
  return {summary:value("summary"),education:value("education"),
    qualifications:value("qualifications"),selfPr:value("selfPr")};
}
