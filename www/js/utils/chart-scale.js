/**
 * @fileoverview Chart scale helper shared by the canvas charts (rate trends, anomalies).
 * @module utils/chart-scale
 */

/** Chart scale: the largest value, but never 0 (all-zero periods would divide by 0). */
export function chartScaleMax(values) {
    const max = Math.max(0, ...values.map(v => Number(v) || 0));
    return max > 0 ? max : 1;
}
