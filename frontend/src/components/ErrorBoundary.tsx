import Alert from "@cloudscape-design/components/alert";
import Button from "@cloudscape-design/components/button";
import { Component, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

interface State { error: Error | null }

class Boundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };
  static getDerivedStateFromError(error: Error): State { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Alert type="error" header="Something went wrong on this page" action={<Button onClick={() => this.setState({ error: null })}>Try again</Button>}>
        {this.state.error.message}
      </Alert>
    );
  }
}

/** Catches render errors per page; navigating elsewhere resets it. */
export function ErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <Boundary key={pathname}>{children}</Boundary>;
}
