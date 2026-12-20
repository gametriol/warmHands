import { ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { bedrockClient } from '../aws/clients.js';
import { config } from '../config/env.js';

function matchShelter(text, shelters) {
  const forSplit = text.split(/\bfor\b/i);
  const prioritizedText = forSplit.length > 1 ? forSplit.slice(1).join(' for ') : text;

  const keywordMap = [
    ['kashmere', 'sh-kashmere-gate'],
    ['rain basera', 'sh-kashmere-gate'],
    ['aiims', 'sh-aiims'],
    ['anand vihar', 'sh-anand-vihar'],
    ['old delhi', 'sh-old-delhi'],
    ['sarai kale', 'sh-sarai-kale-khan'],
  ];

  for (const candidateText of [prioritizedText, text]) {
    const lower = candidateText.toLowerCase();
    for (const [kw, id] of keywordMap) {
      if (lower.includes(kw)) {
        const hit = shelters.find((s) => s.shelterId === id);
        if (hit) return hit;
      }
    }

    for (const s of shelters) {
      if (lower.includes(s.name.toLowerCase()) || lower.includes(s.shelterId.toLowerCase())) {
        return s;
      }
    }
  }
  return shelters[0] || null;
}

function matchBundle(text, bundles, requestedQty) {
  const lower = text.toLowerCase();

  const idMatch = text.match(/\b(BND-\d+)\b/i);
  if (idMatch) {
    const byId = bundles.find((b) => b.bundleId.toLowerCase() === idMatch[1].toLowerCase());
    if (byId) return byId;
  }

  if (lower.includes('bulk') || lower.includes('warehouse') || (requestedQty && requestedQty > 50)) {
    const bulk = bundles.find((b) => b.quantity >= 60 && b.status === 'AVAILABLE')
      || bundles.find((b) => b.quantity >= 60);
    if (bulk) return bulk;
  }

  const available = bundles.filter((b) => b.status === 'AVAILABLE');
  if (lower.includes('jacket')) {
    return available.find((b) => b.itemType.toLowerCase().includes('jacket')) || available[0] || bundles[0];
  }
  if (lower.includes('woollen') || lower.includes('kit')) {
    return available.find((b) => b.itemType.toLowerCase().includes('woollen')) || available[0] || bundles[0];
  }
  if (lower.includes('blanket')) {
    return available.find((b) => b.itemType.toLowerCase().includes('blanket')) || available[0] || bundles[0];
  }

  return available[0] || bundles[0] || null;
}

function detectActorFromText(text, fallbackActorId) {
  const lower = text.toLowerCase();
  if (lower.includes('unverified') || /\bguest\b/.test(lower)) return 'guest-unverified';
  if (/\brohan\b/.test(lower)) return 'volunteer-rohan';
  if (/\bmeera\b/.test(lower)) return 'volunteer-meera';
  if (/\bananya\b/.test(lower) || /\bcoordinator\b/.test(lower)) return 'coordinator-ananya';
  return fallbackActorId || null;
}

export function parseFieldReportDeterministic(reportText, { shelters = [], bundles = [], actorId = null } = {}) {
  const text = String(reportText || '').trim();
  const lower = text.toLowerCase();

  const tempMatch = text.match(/(-?\d+(?:\.\d+)?)\s*°?\s*(?:c|deg|celsius)\b/i)
    || text.match(/temp(?:erature)?\s+(?:dropped\s+to|at|to|is)\s*(-?\d+(?:\.\d+)?)/i);
  const tempC = tempMatch ? Math.round(Number(tempMatch[1])) : undefined;

  const peopleMatch = text.match(/(\d+)\s+(?:more\s+)?(?:people|persons|arrived|guests|residents)/i);
  const blanketDeltaMatch = text.match(/(?:\+|add\s+|need\s+)?(\d+)\s+(?:more\s+)?(?:blankets|jackets|kits|items|units)/i);
  const reduceMatch = text.match(/(?:reduce|decrease|remove|cut)(?:\s+\w+){0,3}\s+by\s+(\d+)/i);

  const isClaimIntent = /\b(claims?|claimed|claiming|pickup|pick up|grabs?|grabbed|dispatch bundle|reserves?|reserved)\b/i.test(lower);
  const isOverrideIntent = /\b(override|emergency override|force priority)\b/i.test(lower);

  const detectedActorId = detectActorFromText(text, actorId);
  const matchedShelter = matchShelter(text, shelters);

  if (isClaimIntent) {
    const qtyMatch = text.match(/(\d+)\s*(?:blankets|jackets|kits|items|units)/i);
    const requestedQuantity = qtyMatch ? Number(qtyMatch[1]) : undefined;
    const matchedBundle = matchBundle(text, bundles, requestedQuantity);
    return {
      action: 'claim',
      actorId: detectedActorId || 'volunteer-rohan',
      bundleId: matchedBundle?.bundleId || 'BND-101',
      shelterId: matchedShelter?.shelterId || null,
      requestedQuantity: requestedQuantity ?? matchedBundle?.quantity,
      summary: `Claim ${requestedQuantity ?? matchedBundle?.quantity ?? ''} items from ${matchedBundle?.bundleId || 'bundle'} for ${matchedShelter?.name || 'shelter'}`,
    };
  }

  if (isOverrideIntent) {
    const matchedBundle = matchBundle(text, bundles, null);
    return {
      action: 'emergencyOverride',
      actorId: detectedActorId || 'coordinator-ananya',
      shelterId: matchedShelter?.shelterId || shelters[0]?.shelterId,
      bundleId: matchedBundle?.bundleId,
      reason: text,
      summary: `Emergency override for ${matchedShelter?.name || 'critical shelter'}`,
    };
  }

  let addDemand = 0;
  if (reduceMatch) {
    addDemand = -Number(reduceMatch[1]);
  } else if (peopleMatch) {
    addDemand = Number(peopleMatch[1]);
  } else if (blanketDeltaMatch) {
    addDemand = Number(blanketDeltaMatch[1]);
  } else if (lower.includes('urgent') || lower.includes('surge')) {
    addDemand = 15;
  }

  return {
    action: 'updateShelterNeed',
    actorId: detectedActorId || 'coordinator-ananya',
    shelterId: matchedShelter?.shelterId || shelters[0]?.shelterId,
    tempC,
    addDemand,
    reason: text,
    summary: `Update ${matchedShelter?.name || 'shelter'}${tempC !== undefined ? ` temp=${tempC}C` : ''}${addDemand ? ` demand=${addDemand > 0 ? '+' : ''}${addDemand}` : ''}`,
  };
}

export async function parseFieldReportWithBedrockOrLocal(reportText, contextData) {
  if (!config.useBedrock) {
    return {
      parserMode: 'deterministic-local',
      parsed: parseFieldReportDeterministic(reportText, contextData),
    };
  }

  try {
    const shelterSummary = (contextData.shelters || [])
      .map((s) => `${s.shelterId}:${s.name}(${s.tempC}C)`)
      .join(', ');
    const bundleSummary = (contextData.bundles || [])
      .map((b) => `${b.bundleId}:${b.itemType}x${b.quantity}[${b.status}]`)
      .join(', ');

    const systemPrompt = [
      'You parse North Indian winter relief dispatch field updates into strict JSON.',
      'Return ONLY a JSON object with keys: action ("updateShelterNeed"|"claim"|"emergencyOverride"), actorId ("volunteer-rohan"|"volunteer-meera"|"guest-unverified"|"coordinator-ananya"), shelterId, bundleId (if claim), tempC (number or null), addDemand (integer), requestedQuantity (number or null), summary (string).',
      `Shelters: ${shelterSummary}`,
      `Bundles: ${bundleSummary}`,
    ].join('\n');

    const response = await bedrockClient.send(
      new ConverseCommand({
        modelId: config.bedrockModelId,
        system: [{ text: systemPrompt }],
        messages: [{ role: 'user', content: [{ text: reportText }] }],
        inferenceConfig: { maxTokens: 300, temperature: 0 },
      })
    );

    const textOut = response.output?.message?.content?.[0]?.text || '';
    const jsonMatch = textOut.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('Bedrock response did not contain JSON');
    }
    const parsedJson = JSON.parse(jsonMatch[0]);
    const fallback = parseFieldReportDeterministic(reportText, contextData);

    return {
      parserMode: 'bedrock-converse',
      parsed: {
        ...fallback,
        ...Object.fromEntries(Object.entries(parsedJson).filter(([, v]) => v !== null && v !== undefined)),
        reason: reportText,
      },
    };
  } catch (err) {
    console.warn(`[WarmHands] Bedrock fallback to local parser: ${err.message}`);
    return {
      parserMode: 'deterministic-local-fallback',
      bedrockFallbackReason: err.message,
      parsed: parseFieldReportDeterministic(reportText, contextData),
    };
  }
}
