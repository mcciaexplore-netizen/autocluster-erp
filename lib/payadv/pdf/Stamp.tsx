import { StyleSheet, Text, View } from "@react-pdf/renderer";

/**
 * Ported unchanged from the original Payment Advice app (lib/pdf/Stamp.tsx): size, tilt, position and
 * colours are deliberate and were regression-tested by rendering real PDFs. Re-render and look at the
 * output before changing any of it.
 *
 * Digital "stamp" overlay for a signature-box footer cell — a clean bordered
 * rectangle with a slight rotation for a stamped feel, not an attempt at
 * rough ink-texture artwork (unreliable in a generated PDF). Renders name +
 * date INSIDE the stamp itself, per the spec — never as separate text
 * elsewhere in the cell. Solid brand colors, same box style across all
 * three uses (Submitted/Recommended/Verified), only the accent color differs.
 */
export type StampColor = "navy" | "green" | "amber";

const COLORS: Record<StampColor, { border: string; text: string }> = {
  navy: { border: "#0B1F3A", text: "#0B1F3A" },
  green: { border: "#2E8B57", text: "#2E8B57" },
  amber: { border: "#B8790C", text: "#B8790C" }, // darkened from the UI's #E8A33D for print legibility
};

const styles = StyleSheet.create({
  wrapper: {
    position: "absolute",
    bottom: 7,
    right: 6,
  },
  flowWrapper: {
    alignSelf: "flex-end",
    marginBottom: 7,
  },
  box: {
    borderWidth: 1,
    borderStyle: "solid",
    borderRadius: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
    width: 94,
    transform: "rotate(-5deg)",
  },
  // The inFlow layout (used by the original's Forwarding Memo, which this port
  // does not have) sits directly in the signature block's normal document flow
  // (not absolutely positioned in a corner), so the -5deg tilt is dropped there
  // only. Payment Advice / Cash Voucher / Refund stamps keep their tilt via
  // `box` above. Do NOT merge `box` and `boxFlow` back into one style: that
  // once silently un-rotated every stamp (see the original's AGENT_HANDOFF).
  boxFlow: {
    borderWidth: 1,
    borderStyle: "solid",
    borderRadius: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
    width: 94,
  },
  label: {
    fontFamily: "Helvetica-Bold",
    fontSize: 8,
    letterSpacing: 0.55,
    textAlign: "center",
  },
  name: {
    fontFamily: "Helvetica-Bold",
    fontSize: 7,
    textAlign: "center",
    marginTop: 2,
  },
  date: {
    fontSize: 6.5,
    textAlign: "center",
    marginTop: 2,
  },
});

export function Stamp({
  label,
  name,
  date,
  color,
  inFlow = false,
}: {
  label: string;
  name: string;
  date: string;
  color: StampColor;
  inFlow?: boolean;
}) {
  const { border, text } = COLORS[color];
  return (
    <View style={inFlow ? styles.flowWrapper : styles.wrapper}>
      <View style={[inFlow ? styles.boxFlow : styles.box, { borderColor: border }]}>
        <Text style={[styles.label, { color: text }]}>{label}</Text>
        <Text style={[styles.name, { color: text }]}>{name}</Text>
        <Text style={[styles.date, { color: text }]}>{date}</Text>
      </View>
    </View>
  );
}
