// v1's risk map (src/perms.js), trimmed to the tools v2 serves: in v2 it becomes each tool's Swarm level and label.
export const RISK = {
  // money and positions
  sim_order: { level: 'sensitive', label: 'Place orders in the simulator' },
  sim_cancel: { level: 'sensitive', label: 'Cancel simulator orders' },
  sim_modify: { level: 'sensitive', label: 'Move simulator orders (price or quantity)' },
  sim_bracket: { level: 'sensitive', label: 'Set or move the stop-loss and target of a position' },
  sim_cash: { level: 'sensitive', label: 'Deposit or withdraw simulator money' },
  sim_reset: { level: 'sensitive', label: 'Reset the simulator' },
  // data the user owns
  coach_set_rule: { level: 'sensitive', label: 'Change your trading rules' },
  coach_remove_rule: { level: 'sensitive', label: 'Remove trading rules' },
  // low risk writes: allowed by default, can be changed
  watchlist_add: { level: 'write', label: 'Add to the watchlist' },
  watchlist_import: { level: 'write', label: 'Import a TradingView watchlist' },
  watchlist_remove: { level: 'write', label: 'Remove from the watchlist' },
  watchlist_update: { level: 'write', label: 'Edit the watchlist (sections, symbols)' },
  watchlist_reorder: { level: 'write', label: 'Reorder the watchlist' },
  watchlist_sort: { level: 'write', label: 'Sort the watchlist' },
  watchlist_clear: { level: 'sensitive', label: 'Clear the whole watchlist' },
  chart_control: { level: 'write', label: 'Control the chart (symbol, interval, type, indicators)' },
  user_set_level: { level: 'write', label: 'Change your level' },
  coach_learn: { level: 'write', label: 'Let the coach adjust rules from your history' },
};
