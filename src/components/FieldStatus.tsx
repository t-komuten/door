import { display, type Field, type Definition } from "../lib/fieldDisplay";
export function FieldStatus({
  field,
  definition,
  sheet = false,
}: {
  field: Field;
  definition: Definition;
  sheet?: boolean;
}) {
  const v = display(field, definition);
  return (
    <div className="field-status">
      {sheet && "いまの表示："}
      <strong>{v.value}</strong> {v.mark && <span data-label={v.mark}>{v.mark}</span>}
      {v.previous && <div>{v.previous}</div>}
      {sheet && (
        <>
          {v.notes.map((note) => (
            <div key={note}>{note}</div>
          ))}
          <small data-label={v.source}>{v.source}</small>
          {"legacyNote" in field && field.legacyNote && <div>以前の一言：「{field.legacyNote}」</div>}
        </>
      )}
    </div>
  );
}
