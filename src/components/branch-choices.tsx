import { extraBranches, programmeGroups } from "@/lib/programmes";

type Props = {
    selected: string[];
    onChange: (values: string[]) => void;
    existing?: string[];
};

export function BranchChoices({ selected, onChange, existing = [] }: Props) {
    const other = extraBranches(existing);
    const groups: Pick<typeof programmeGroups[number], "name" | "programmes">[] = [...programmeGroups];
    if (other.length) {
        groups.push({ name: "Other saved branches",
            programmes: other.map(value => ({ short: "Saved · " + value, value })) });
    }
    return <fieldset className="min-w-0 space-y-4">
        <legend className="text-sm font-semibold text-slate-900">Eligible branches</legend>
        {groups.map(({name, programmes}) => {
            const values = programmes.map(p => p.value);
            const count = values.filter(value => selected.includes(value)).length;
            const all = count === values.length;
            return <div key={name}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                    <span className="text-sm font-medium text-slate-700">{name} · {count}/{values.length}</span>
                    <button type="button" className="px-1 py-1.5 text-xs font-semibold text-indigo-700 hover:underline"
                        aria-label={(all ? "Clear" : "Select all") + " " + name.toLowerCase() + " branches"}
                        onClick={() => onChange(all ? selected.filter(v => !values.includes(v)) : [...new Set([...selected, ...values])])}>
                        {all ? "Clear" : "Select all"}
                    </button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                    {programmes.map(({value, short, label}) => {
                        const checked = selected.includes(value);
                        return <label key={value} title={label ?? value}
                            className={"flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium " +
                                (checked ? "border-indigo-300 bg-indigo-50 text-indigo-900" : "border-slate-200 text-slate-800 hover:bg-slate-50")}>
                            <input name="branch" type="checkbox" value={value} checked={checked} className="size-4 shrink-0 accent-indigo-600"
                                onChange={e => onChange(e.target.checked ? [...selected, value] : selected.filter(v => v !== value))}/>
                            <span className="min-w-0 [overflow-wrap:anywhere]">{short}</span>
                        </label>;
                    })}
                </div>
            </div>;
        })}
    </fieldset>;
}
