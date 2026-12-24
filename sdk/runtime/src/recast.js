import { RecastNavigationBackend } from '../../../modules/navigation/RecastNavigationBackend.js';

export const createRecastNavigation = options => new RecastNavigationBackend(options);
