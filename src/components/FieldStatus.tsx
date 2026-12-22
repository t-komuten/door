import { fieldDisplay, labels, type Definition, type Field } from "../lib/fieldDisplay";

export function FieldStatus({ field, definition, sheet = false }: {
  field: Field; definition: Definition; sheet?: boolean;
}) {
  const { value, badge, help, previous, origin, category } = fieldDisplay(field, definition);
  return <div className="field-status">
    {sheet && "いまの表示："}<strong>{value}</strong>
    {badge && <span className="field-tag" data-auto={badge === labels.auto} data-empty={badge === labels.empty}>{badge}</span>}
    {sheet && origin && origin !== badge && <span className="field-tag" data-source={category}>{origin}</span>}
    {previous.map((line, i) => <div key={i}>{line}</div>)}
    {help.map(line => <div key={line}>{line}</div>)}
    {sheet && "legacyNote" in field && field.legacyNote && <div>以前の一言：「{field.legacyNote}」</div>}
  </div>;
}
