import {Tags} from 'aws-cdk-lib';

export const budgetTagKey = 'IpadGameBudgetScope';
export const budgetTagValue = 'production';

export function tagGameBilling(target) {
  Tags.of(target).add('Project', 'ipad-game');
  Tags.of(target).add(budgetTagKey, budgetTagValue);
}
