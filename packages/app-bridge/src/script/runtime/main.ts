import { installFrameBridge } from './frame-bridge';

/** The dashboard origin: the head script wraps this bundle in a function that takes it as this parameter. */
declare const DASHBOARD_ORIGIN: string;

installFrameBridge(DASHBOARD_ORIGIN);
