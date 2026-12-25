/** A JavaScript dialog (`alert`, `confirm`, `prompt`) that is open on a page. */
export interface PageDialog {
	type: string;
	message: string;
	/** Only for `prompt`: the text the page pre-filled. */
	defaultPrompt?: string;
}

/** Map `Page.javascriptDialogOpening`'s params to a {@link PageDialog}. */
export function toPageDialog(params: Record<string, unknown>): PageDialog {
	const dialog: PageDialog = { type: String(params.type ?? 'alert'), message: String(params.message ?? '') };
	if (dialog.type === 'prompt') dialog.defaultPrompt = String(params.defaultPrompt ?? '');
	return dialog;
}

/**
 * Raised for a page command that cannot finish because a dialog is open. The
 * page's scripts are suspended until someone answers it, so without this the
 * command would only fail after the 30 second CDP timeout, with no cause.
 */
export class DialogOpenError extends Error {
	/** `sent` is true when the dialog opened while the command was already running. */
	constructor(readonly dialog: PageDialog, readonly sent: boolean) {
		super(
			`The page has a JavaScript ${dialog.type} dialog open: ${JSON.stringify(dialog.message)}. Answer it with browser_dialog (POST /dialog). `
			+ (sent
				? 'It opened during this call, and the page continues after the answer. Check the page before you repeat the call.'
				: 'This call was not carried out. Repeat it after the answer.'),
		);
	}
}

/**
 * Whether a CDP command still gets an answer while a dialog is open. Everything
 * that needs the page's renderer waits for the dialog, so only commands the
 * browser process handles itself are let through.
 */
export function worksDuringDialog(method: string): boolean {
	return method === 'Page.handleJavaScriptDialog' || /^(Network|Target|Browser|JsDebug)\./.test(method);
}
