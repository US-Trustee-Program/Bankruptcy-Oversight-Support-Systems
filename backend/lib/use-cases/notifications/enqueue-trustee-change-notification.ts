import { ApplicationContext } from '../../adapters/types/basic';
import { TrusteeChangeSet } from '@common/cams/notifications';
import { TrusteeChangeNotificationEvent } from '@common/cams/dataflow-events';
import { ApiToDataflowsGateway } from '../gateways.types';
import DateHelper from '@common/date-helper';
import { buildTrusteeProfileLink } from './trustee-change-formatting';

export async function enqueueTrusteeChangeNotification(
  context: ApplicationContext,
  gateway: ApiToDataflowsGateway,
  changeSet: TrusteeChangeSet,
  trusteeId: string,
): Promise<void> {
  const enrichedChangeSet: TrusteeChangeSet = {
    ...changeSet,
    author: {
      name: context.session.user.name,
      email: context.session.user.email,
    },
    changedAt: DateHelper.getCurrentIsoTimestamp(),
  };
  const profileLink = buildTrusteeProfileLink(trusteeId);
  if (profileLink) enrichedChangeSet.profileLink = profileLink;
  const event: TrusteeChangeNotificationEvent = { changeSet: enrichedChangeSet };
  await gateway.queueTrusteeChangeNotification(event);
}
