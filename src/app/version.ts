import { version } from '../../package.json';

/**
 * The version of the application. The simulation engine has its own (ENGINE_VERSION), which is written into every
 * result and changes only when results can change.
 */
export const APP_VERSION = version;
