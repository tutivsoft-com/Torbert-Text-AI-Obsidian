export interface WeakTitleSuggestion {
  path: string;
  currentBaseName: string;
  suggestedBaseName: string;
  reason: string;
}

export interface SimilarNotePair {
  leftPath: string;
  rightPath: string;
  similarity: number;
}

export const parseFolderList = (value: string): string[] => [...new Set(value
  .split(/[\n,]+/)
  .map((folder) => folder.trim().replace(/^\/+|\/+$/g, ""))
  .filter(Boolean))];

export const isWeakTitle = (baseName: string): boolean => {
  const normalized = baseName.toLowerCase().trim();

  return [
    /^untitled(?:\s+\d+)?$/,
    /^new note(?:\s+\d+)?$/,
    /^note(?:\s+\d+)?$/,
    /^draft(?:\s+\d+)?$/,
    /^\d{4}-\d{2}-\d{2}(?:[\s_-]\d+)?$/,
    /^\d{8}(?:[\s_-]\d+)?$/,
    /^20\d{2}[\s_-]?\d{1,2}[\s_-]?\d{1,2}$/,
  ].some((pattern) => pattern.test(normalized));
};

export const normalizeNoteForSimilarity = (content: string): string => content
  .replace(/^---\n[\s\S]*?\n---\n?/, "")
  .replace(/```[\s\S]*?```/g, " ")
  .replace(/https?:\/\/\S+/gi, " ")
  .toLowerCase()
  .replace(/[^\p{L}\p{N}\s]/gu, " ")
  .replace(/\s+/g, " ")
  .trim();

export const noteSimilarity = (left: string, right: string): number => {
  const leftTokens = new Set(normalizeNoteForSimilarity(left).split(" ").filter((token) => token.length > 2));
  const rightTokens = new Set(normalizeNoteForSimilarity(right).split(" ").filter((token) => token.length > 2));

  if (leftTokens.size < 8 || rightTokens.size < 8) {
    return 0;
  }

  const intersection = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  const smallerSetSize = Math.min(leftTokens.size, rightTokens.size);

  return smallerSetSize === 0 ? 0 : intersection / smallerSetSize;
};

export const cleanupMarkdownStructure = (text: string): string => {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const cleaned: string[] = [];
  let previousHeadingLevel = 0;
  let inFence = false;

  for (const rawLine of lines) {
    let line = rawLine.replace(/[ \t]+$/g, "");

    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      cleaned.push(line);
      continue;
    }

    if (!inFence) {
      line = line
        .replace(/^(#{1,6})([^\s#])/g, "$1 $2")
        .replace(/^(\s*)[-*+]\s+\[done\]\s*/i, (_match, indent) => `${indent}- [x] `)
        .replace(/^(\s*)[-*+]\s+\[todo\]\s*/i, (_match, indent) => `${indent}- [ ] `)
        .replace(/^(\s*)[-*+]\s+\[x\]\s*/i, (_match, indent) => `${indent}- [x] `)
        .replace(/^(\s*)[-*+]\s+\[\s*\]\s*/g, (_match, indent) => `${indent}- [ ] `)
        .replace(/^(\s*)[-*+]\s+/g, (_match, indent) => `${indent.replace(/\t/g, "  ")}- `);

      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (headingMatch) {
        let level = headingMatch[1].length;
        if (previousHeadingLevel > 0 && level > previousHeadingLevel + 1) {
          level = previousHeadingLevel + 1;
        }
        previousHeadingLevel = level;
        line = `${"#".repeat(level)} ${headingMatch[2].trim()}`;

        while (cleaned.length > 0 && cleaned[cleaned.length - 1] === "") {
          cleaned.pop();
        }
        if (cleaned.length > 0) {
          cleaned.push("");
        }
        cleaned.push(line);
        cleaned.push("");
        continue;
      }
    }

    cleaned.push(line);
  }

  return cleaned
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
};

// Match the generated checklist and leave nearby headings and prose intact.
const actionItemsSection = /^## Action Items[ \t]*(?:\r?\n|(?![\s\S]))(?:[ \t]*\r?\n|[ \t]*[-*+][ \t]+\[[ xX]\](?:[ \t]+[^\r\n]*)?(?:\r?\n|(?![\s\S])))*/im;

function maskFencedCode(text: string): { searchable: string; unclosedFenceStart?: number } {
  let fence: { marker: string; offset: number } | undefined;
  const searchable = text.replace(/^[^\r\n]+/gm, (line, offset: number) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence.marker) && !marker[2].trim()) fence = undefined;
    } else {
      if (!marker || (marker[1][0] === "`" && marker[2].includes("`"))) return line;
      fence = { marker: marker[1], offset };
    }
    // Preserve offsets and keep fenced lines from matching checklist syntax.
    return "\0".repeat(line.length);
  });
  return { searchable, unclosedFenceStart: fence?.offset };
}

const extractUnfencedActionItems = (text: string): string[] => {
  const actionPatterns = [
    /\b(todo|to-do|follow up|follow-up|action|next step|deadline|due|call|email|send|schedule|review|fix|ship|pay|renew)\b/i,
    /@\w+/,
    /\b\d{4}-\d{2}-\d{2}\b/,
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}\b/i,
  ];

  return [...new Set(text
    .replace(actionItemsSection, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^[-*+]\s+\[[xX]\]/.test(line) && (/^[-*+]\s+\[ \]/.test(line) || actionPatterns.some((pattern) => pattern.test(line))))
    .map((line) => line.replace(/^[-*+]\s+/, "").replace(/^\[[ xX]\]\s+/, "").trim())
    .map((line) => `- [ ] ${line}`))];
};

export const extractActionItems = (text: string): string[] => extractUnfencedActionItems(maskFencedCode(text).searchable);

export const applyActionItemsSection = (text: string): { newText: string; count: number } => {
  const { searchable, unclosedFenceStart } = maskFencedCode(text);
  const actionItems = extractUnfencedActionItems(searchable);
  if (!actionItems.length) return { newText: text, count: 0 };
  const newline = text.match(/\r?\n/)?.[0] ?? "\n";
  const section = ["## Action Items", "", ...actionItems, ""].join(newline);
  const existing = actionItemsSection.exec(searchable);

  if (existing) {
    const start = existing.index;
    const nextSection = text.slice(start + existing[0].length);
    return {
      newText: text.slice(0, start) + section + (nextSection ? newline + nextSection : ""),
      count: actionItems.length,
    };
  }

  if (unclosedFenceStart !== undefined) {
    const beforeFence = text.slice(0, unclosedFenceStart);
    const separator = beforeFence.endsWith(newline + newline) ? "" : newline;
    return {
      newText: beforeFence + separator + section + newline + text.slice(unclosedFenceStart),
      count: actionItems.length,
    };
  }

  return {
    newText: text.trimEnd() + newline + newline + section,
    count: actionItems.length,
  };
};
