import { useEffect, useRef, type ReactNode } from "react";

export type ModelRow<Id extends string> = {
  id: Id;
  name: string;
  /** Stands out beside the name, such as "Recommended". */
  badge?: string;
  tags: readonly string[];
  about: string;
  languages: string;
  /** Its size, or what stands in for one. */
  size: ReactNode;
  installed: boolean;
};

/** Models side by side, to choose one of. The rows scroll under the headings when they do not fit. */
export function ModelTable<Id extends string>({ label, rows, chosen, choose }: {
  label: string;
  rows: readonly ModelRow<Id>[];
  chosen: Id;
  choose: (id: Id) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  // The one chosen may be further down a long list.
  useEffect(() => {
    void listRef.current?.querySelector(":checked")?.closest("tr")?.scrollIntoView({ block: "nearest" });
  }, []);
  const count = useRef(rows.length);
  // Rows were added at the end: go to the first of them. What added them may be gone.
  useEffect(() => {
    if (rows.length > count.current) listRef.current?.querySelectorAll("input")[count.current]?.focus();
    count.current = rows.length;
  }, [rows.length]);
  return (
    <div className="model-scroll" ref={listRef}>
      <table className="model-table">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr>
            <th scope="col">Model</th>
            <th scope="col" className="about">Good for</th>
            <th scope="col">Languages</th>
            <th scope="col" className="size">Size</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            // The radio button does this for the keyboard.
            <tr key={row.id} className={row.id === chosen ? "on" : undefined} onClick={() => choose(row.id)}>
              <th scope="row">
                <label>
                  <input type="radio" name={label} checked={row.id === chosen} onChange={() => choose(row.id)} />
                  <span>
                    {row.name}
                    {row.badge && <> <span className="welcome-tag">{row.badge}</span></>}
                  </span>
                </label>
                {row.tags.length > 0 && <small>{row.tags.join(" · ")}</small>}
              </th>
              <td className="about">{row.about}</td>
              <td>{row.languages}</td>
              <td className="size">
                {row.size}
                {row.installed && <small className="installed">Installed</small>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
