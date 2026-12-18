import { Component, type ErrorInfo, type ReactNode } from "react";
import { ErrorStatePage } from "./StatusPage";

interface Props {
  /** Changing this value resets the boundary, so navigating away recovers. */
  resetKey?: unknown;
  /** A short label for where the error happened, shown in the panel. */
  where?: string;
  children: ReactNode;
}
interface State {
  error: Error | null;
  info: string;
}

/**
 * Catches render errors in its subtree and shows a recoverable panel instead of
 * letting one thrown error unmount the whole app (a blank page). Resets when
 * `resetKey` changes, so moving to another route clears a page-level failure.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, info: "" };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep the detail for the dev panel; this also surfaces it in the console.
    this.setState({ info: info.componentStack ?? "" });
    console.error("A view crashed and was contained by the error boundary:", error);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null, info: "" });
    }
  }

  render() {
    const { error, info } = this.state;
    if (!error) return this.props.children;
    const detail = import.meta.env.DEV
      ? `${String(error?.stack || error)}${info ? `\n\nComponent stack:${info}` : ""}`
      : undefined;
    const root = this.props.where === "the dashboard";
    return (
      <ErrorStatePage
        onRetry={() => this.setState({ error: null, info: "" })}
        detail={detail}
        dotGrid={root}
        compact={!root}
      />
    );
  }
}
