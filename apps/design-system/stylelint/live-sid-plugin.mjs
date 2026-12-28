import stylelint from 'stylelint';
import breakpoints from '../src/styling/tokens/breakpoints.json' with { type: 'json' };

const {
  createPlugin,
  utils: { report, ruleMessages, validateOptions },
} = stylelint;

const ALLOWED_PX = Object.values(breakpoints);

const containerSizes = 'live-sid/container-sizes';
const containerMessages = ruleMessages(containerSizes, {
  rejected: (length) =>
    `Unexpected container query length "${length}"; use one of ${ALLOWED_PX.map((n) => `${n}px`).join(', ')}`,
});

/** An `@container` query's lengths must be one of the named sizes in `breakpoints.json`. */
const containerSizesRule = (primary) => (root, result) => {
  if (!validateOptions(result, containerSizes, { actual: primary })) return;

  root.walkAtRules(/^container$/i, (atRule) => {
    for (const [length, value, unit] of atRule.params.matchAll(
      /(?<![\w.-])(\d*\.?\d+)([a-z%]*)/gi,
    )) {
      if (unit.toLowerCase() === 'px' && ALLOWED_PX.includes(Number(value))) continue;
      report({
        result,
        ruleName: containerSizes,
        message: containerMessages.rejected(length),
        node: atRule,
        word: length,
      });
    }
  });
};
containerSizesRule.ruleName = containerSizes;
containerSizesRule.messages = containerMessages;
containerSizesRule.meta = { fixable: false };

const layeredComponents = 'live-sid/layered-components';
const layeredMessages = ruleMessages(layeredComponents, {
  rejected: (selector) =>
    `Unexpected rule "${selector}" outside "@layer components"; unlayered styles beat every layer`,
});

function isInComponentsLayer(node) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === 'atrule' && parent.name.toLowerCase() === 'layer') {
      return parent.params.trim() === 'components';
    }
  }
  return false;
}

function isKeyframeStep(node) {
  return node.parent?.type === 'atrule' && /^(-\w+-)?keyframes$/i.test(node.parent.name);
}

/** Every rule in a `.svelte` `<style>` sits inside `@layer components { }`. */
const layeredComponentsRule = (primary) => (root, result) => {
  if (!validateOptions(result, layeredComponents, { actual: primary })) return;

  const file = root.source?.input.file ?? result.opts?.from ?? '';
  if (!file.endsWith('.svelte')) return;

  root.walkRules((rule) => {
    if (isKeyframeStep(rule) || isInComponentsLayer(rule)) return;
    report({
      result,
      ruleName: layeredComponents,
      message: layeredMessages.rejected(rule.selector),
      node: rule,
    });
  });
};
layeredComponentsRule.ruleName = layeredComponents;
layeredComponentsRule.messages = layeredMessages;
layeredComponentsRule.meta = { fixable: false };

export default [
  createPlugin(containerSizes, containerSizesRule),
  createPlugin(layeredComponents, layeredComponentsRule),
];
