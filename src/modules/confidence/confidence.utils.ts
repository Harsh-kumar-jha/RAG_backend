/**
 * Confidence Scoring Utilities
 * Helper functions for confidence calculations and transformations
 */

import { ConfidenceLabel } from "../confidence/confidence.interface";

/**
 * Map confidence score to color for UI visualization
 */
export function scoreToColor(score: number): string {
  if (score >= 90) return "#10B981"; // Green - highly confident
  if (score >= 75) return "#3B82F6"; // Blue - confident
  if (score >= 50) return "#F59E0B"; // Amber - partial confidence
  return "#EF4444"; // Red - low confidence
}

/**
 * Map confidence label to human-readable text
 */
export function labelToText(label: ConfidenceLabel): string {
  const mapping: Record<ConfidenceLabel, string> = {
    highly_confident: "Highly Confident",
    confident: "Confident",
    partial_confidence: "Partial Confidence",
    low_confidence: "Low Confidence",
  };
  return mapping[label];
}

/**
 * Get emoji representation of confidence
 */
export function labelToEmoji(label: ConfidenceLabel): string {
  const mapping: Record<ConfidenceLabel, string> = {
    highly_confident: "✅",
    confident: "👍",
    partial_confidence: "⚠️",
    low_confidence: "❌",
  };
  return mapping[label];
}

/**
 * Format score with decimal places
 */
export function formatScore(score: number, decimals: number = 1): string {
  return score.toFixed(decimals);
}

/**
 * Get confidence percentile (for analytics)
 */
export function getConfidencePercentile(score: number, allScores: number[]): number {
  if (allScores.length === 0) return 50;
  const sortedScores = [...allScores].sort((a, b) => a - b);
  const rank = sortedScores.filter((s) => s < score).length;
  return (rank / sortedScores.length) * 100;
}

/**
 * Calculate confidence trend (improving/declining)
 */
export function calculateConfidenceTrend(
  previousScore: number,
  currentScore: number
): {
  trend: "improving" | "declining" | "stable";
  change: number;
  percentage: number;
} {
  const change = currentScore - previousScore;
  const percentage = (change / Math.max(previousScore, 1)) * 100;

  let trend: "improving" | "declining" | "stable";
  if (change > 5) trend = "improving";
  else if (change < -5) trend = "declining";
  else trend = "stable";

  return {
    trend,
    change,
    percentage,
  };
}

/**
 * Aggregate scores for metrics
 */
export function aggregateScores(scores: number[]): {
  mean: number;
  median: number;
  stdDev: number;
  min: number;
  max: number;
  q25: number;
  q75: number;
} {
  if (scores.length === 0) {
    return { mean: 0, median: 0, stdDev: 0, min: 0, max: 0, q25: 0, q75: 0 };
  }

  const sorted = [...scores].sort((a, b) => a - b);
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const variance =
    scores.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / scores.length;
  const stdDev = Math.sqrt(variance);

  const getQuartile = (p: number) => {
    const index = (p / 100) * (sorted.length - 1);
    const lower = Math.floor(index);
    const upper = Math.ceil(index);
    const weight = index % 1;
    return sorted[lower] * (1 - weight) + sorted[upper] * weight;
  };

  return {
    mean: Math.round(mean * 100) / 100,
    median: sorted[Math.floor(sorted.length / 2)],
    stdDev: Math.round(stdDev * 100) / 100,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    q25: getQuartile(25),
    q75: getQuartile(75),
  };
}

/**
 * Determine if confidence is acceptable
 */
export function isAcceptableConfidence(
  score: number,
  minThreshold: number = 50
): boolean {
  return score >= minThreshold;
}

/**
 * Generate confidence report
 */
export function generateConfidenceReport(
  score: number,
  label: ConfidenceLabel,
  components: {
    retrieval: number;
    reranker: number;
    groundedness: number;
  },
  hallucinations: Array<{ claim: string; confidence: number }>
): string {
  let report = `# Confidence Analysis Report\n\n`;
  report += `**Overall Confidence: ${formatScore(score)}/100 (${labelToText(label)})**\n\n`;
  report += `## Component Scores\n`;
  report += `- Retrieval: ${formatScore(components.retrieval)}/100\n`;
  report += `- Reranker: ${formatScore(components.reranker)}/100\n`;
  report += `- Groundedness: ${formatScore(components.groundedness)}/100\n\n`;

  if (hallucinations.length > 0) {
    report += `## Potential Hallucinations Detected\n`;
    hallucinations.forEach((h) => {
      report += `- **${h.claim}** (${formatScore(h.confidence)}% likely hallucination)\n`;
    });
    report += `\n`;
  }

  report += `## Recommendations\n`;
  if (score >= 85) {
    report += `- This answer is highly reliable and can be used with confidence.\n`;
  } else if (score >= 70) {
    report += `- This answer is generally reliable but should be verified for critical decisions.\n`;
  } else if (score >= 50) {
    report += `- This answer requires human review before use.\n`;
  } else {
    report += `- This answer should not be relied upon without significant additional verification.\n`;
  }

  return report;
}

/**
 * Batch confidence assessment
 */
export function batchAssessConfidence(
  scores: Array<{ id: string; score: number }>
): Map<string, ConfidenceLabel> {
  const assessment = new Map<string, ConfidenceLabel>();

  for (const { id, score } of scores) {
    let label: ConfidenceLabel;
    if (score >= 90) label = "highly_confident";
    else if (score >= 75) label = "confident";
    else if (score >= 50) label = "partial_confidence";
    else label = "low_confidence";

    assessment.set(id, label);
  }

  return assessment;
}
