import { Checkbox } from "@/components/ui/checkbox";
import { Panel } from "@/components/quotations/ui";
import { formatINR } from "@/lib/pricing";
import { pctText, WITNESS_BASE_LABEL, witnessTickLabel, type WitnessTerms } from "@/lib/quotes/witness";

/**
 * The "Witness charges" tick box on the quotation form (Issue #112). `terms` is the percentage and what it is taken on: the quotation's own when it
 * already holds a witness charge, else Settings (null = no percentage set, so the box cannot be ticked). `trfWitnessed`: the enquiry's Test Request
 * Form says the test is witnessed. `chargePaise` is the charge worked out for the form as it stands.
 */
export function WitnessPanel({ terms, ticked, onChange, chargePaise, trfWitnessed }: { terms: WitnessTerms | null; ticked: boolean; onChange: (on: boolean) => void; chargePaise: number; trfWitnessed: boolean }) {
  return (
    <Panel title="Witness charges">
      <label className={`flex items-center gap-3 ${terms ? "" : "opacity-70"}`}>
        <Checkbox checked={ticked} disabled={!terms} onCheckedChange={(v) => onChange(!!v)} aria-label="Witness charges" />
        <span className="font-medium wrap-anywhere">{terms ? witnessTickLabel(terms.pct) : "Witness charges"}</span>
      </label>
      <p className="mt-2 text-sm text-muted-foreground wrap-anywhere">
        {!terms
          ? "The witness charge percentage is not set yet. An Admin sets it in Settings > Quotations."
          : ticked
            ? `Added as its own line: ${pctText(terms.pct)}% of the ${WITNESS_BASE_LABEL[terms.base]} (${formatINR(chargePaise)}). It is taxed like the other lines. Only an Admin changes the percentage.`
            : "No witness charge is added. The line is left out of the quotation."}
      </p>
      {trfWitnessed && terms ? (
        <p className="mt-1 text-sm text-muted-foreground wrap-anywhere">
          {ticked ? "Ticked because the Test Request Form for this enquiry says the test is witnessed. Untick it if no witness charge applies." : "The Test Request Form for this enquiry says the test is witnessed, but no witness charge is added."}
        </p>
      ) : null}
    </Panel>
  );
}
