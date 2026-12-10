import { strategyFromToken, strategyToken, supportedStrategies, type StrategyDescriptor } from '@poker/contracts';

type Part = 'policy' | 'selector';
const unique = (part: Part) => supportedStrategies.map(strategy => strategy[part]).filter((descriptor, index, all) => all.findIndex(other => other.id === descriptor.id) === index);
const policies = unique('policy');
const selectors = unique('selector');

export function policyName(strategy: StrategyDescriptor): string {
  return strategy.policy.id === 'simple-heuristic' ? 'Simple Heuristic' : strategy.policy.id === 'uniform-choice' ? 'Uniform Choice' : strategy.policy.id;
}

function selectorName(id: string): string {
  return id === 'seeded-sampling' ? 'Probability Selector' : id === 'highest-probability' ? 'Highest Probability' : id;
}

export function strategyName(strategy: StrategyDescriptor): string {
  return `${policyName(strategy)} · ${selectorName(strategy.selector.id)}`;
}

/** A Strategy is a Policy and an Action Selector, so each is picked on its own. */
export function StrategySelect({ label, value, disabled, onChange }: { label: string; value: StrategyDescriptor; disabled?: boolean; onChange: (strategy: StrategyDescriptor) => void }) {
  const change = (part: Part, partId: string) => {
    const descriptor = (part === 'policy' ? policies : selectors).find(option => option.id === partId);
    const strategy = descriptor && strategyFromToken(strategyToken({ ...value, [part]: descriptor }));
    if (strategy) onChange(strategy);
  };
  return <fieldset className="strategy-field" disabled={disabled}>
    <legend>{label}</legend>
    <div className="strategy-pair">
      <label>Policy<select value={value.policy.id} onChange={event => change('policy', event.target.value)}>{policies.map(policy => <option key={policy.id} value={policy.id}>{policyName({ ...value, policy })}</option>)}</select></label>
      <label>Action Selector<select value={value.selector.id} onChange={event => change('selector', event.target.value)}>{selectors.map(selector => <option key={selector.id} value={selector.id}>{selectorName(selector.id)}</option>)}</select></label>
    </div>
  </fieldset>;
}
