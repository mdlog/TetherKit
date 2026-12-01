import type { ButtonHTMLAttributes } from 'react';
import type { ActionResult, ControllerState, TetherController } from '../controller';
import { LINK_WAIT_ID } from './LinkNotice';

export interface ActionButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'onClick'> {
  controller: TetherController;
  state: ControllerState;
  /** The action to send on click. */
  action?: string;
  payload?: unknown;
  /** Replace a queued action of the same name (for values where only the latest matters). */
  replace?: boolean;
  /** Called instead of sending `action`, for apps that build the action themselves. */
  onPress?: () => void;
  onResult?: (result: ActionResult) => void;
}

/**
 * A button for a discrete action (NEXT, START…). While the phone is linking it stays operable,
 * because the tap is queued, and shows that it is waiting: a dashed outline, a small spinning
 * ring and `aria-describedby` pointing at the "waiting for the link" text, so the state isn't
 * shown by colour alone (controller-reliability Req 2.3).
 */
export function ActionButton({
  controller,
  state,
  action,
  payload,
  replace,
  onPress,
  onResult,
  className,
  children,
  ...rest
}: ActionButtonProps) {
  const waiting = !state.linked;
  const press = () => {
    if (onPress) return onPress();
    if (!action) return;
    const result = controller.sendAction(action, payload, replace ? { replace } : undefined);
    onResult?.(result);
  };
  return (
    <button
      {...rest}
      type="button"
      className={`${className ?? ''}${waiting ? ' tk-awaiting-link' : ''}`}
      aria-describedby={waiting ? LINK_WAIT_ID : rest['aria-describedby']}
      onClick={press}
    >
      {children}
      {waiting && (
        <svg className="tk-awaiting-link__ring" viewBox="0 0 16 16" aria-hidden>
          <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2" />
        </svg>
      )}
    </button>
  );
}
