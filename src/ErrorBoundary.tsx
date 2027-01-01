import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { resetKey: string; onRetry?: () => void; children: ReactNode };
type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("mechanism render failed", error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="lab-error" role="alert">
          <h2>这一讲暂时无法显示</h2>
          <p>{this.state.error.message}</p>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => {
              this.props.onRetry?.();
              this.setState({ error: null });
            }}
          >
            重试
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
