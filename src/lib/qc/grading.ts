export interface QcProtocolParamRule {
  evalType: string;
  minValue: string | null;
  maxValue: string | null;
  unit: string | null;
}

/**
 * Pure server-side grading function for Device-Specific QC Protocol parameters.
 * Evaluates PASS_FAIL text tokens (Vietnamese/English) and NUMERIC_RANGE tolerances.
 */
export function gradeMeasurement(
  param: QcProtocolParamRule,
  measuredValue: string
): { result: "PASS" | "FAIL"; specDisplay: string } {
  if (param.evalType === "PASS_FAIL") {
    const ok = /^(PASS|DAT|ĐẠT|OK|TRUE|YES)$/i.test(measuredValue.trim());
    return { result: ok ? "PASS" : "FAIL", specDisplay: "Đạt (PASS)" };
  }

  const num = Number(measuredValue);
  const min = param.minValue !== null ? Number(param.minValue) : null;
  const max = param.maxValue !== null ? Number(param.maxValue) : null;
  const unit = param.unit ? ` ${param.unit}` : "";

  let specDisplay = "";
  if (min !== null && max !== null) specDisplay = `${min} – ${max}${unit}`;
  else if (min !== null) specDisplay = `≥ ${min}${unit}`;
  else if (max !== null) specDisplay = `≤ ${max}${unit}`;

  if (!Number.isFinite(num)) {
    return { result: "FAIL", specDisplay };
  }
  const passMin = min === null || num >= min;
  const passMax = max === null || num <= max;
  return { result: passMin && passMax ? "PASS" : "FAIL", specDisplay };
}
