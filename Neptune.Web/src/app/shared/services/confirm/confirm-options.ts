import { IconInterface } from "src/app/shared/components/icon/icon.component";

/**
 * Options passed when opening a confirmation modal
 */
export interface ConfirmOptions {
    /**
     * The title of the confirmation modal
     */
    title: string;

    /**
     * The message in the confirmation modal
     */
    message: string;

    buttonClassYes: string;
    buttonTextYes: string;
    buttonTextNo: string;
    /**
     * Disables the confirm button, e.g. when the message explains why the action can't be taken yet.
     */
    buttonDisabledYes?: boolean;
    /**
     * An optional info box shown under the message, rendered from a template. The message itself goes through
     * DOMPurify, which drops class attributes, so a styled panel can't be written into the message HTML.
     */
    infoPanel?: { title: string; items: string[] };
    icon?: typeof IconInterface;
    iconColor?: string;
}
