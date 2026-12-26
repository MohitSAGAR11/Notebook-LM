import { Component } from "react";
import { AlertIcon } from "../ui/Icons";

/** Keeps a page that breaks, or a page file that won't load, from taking the app with it. */
export default class PageBoundary extends Component {
  state = { hasFailed: false };

  static getDerivedStateFromError() {
    return { hasFailed: true };
  }

  componentDidCatch(error, info) {
    console.error("[page]", error, info.componentStack);
  }

  render() {
    if (!this.state.hasFailed) return this.props.children;
    return (
      <div className="alert" role="alert">
        <AlertIcon size={18} />
        <div>
          <h1 className="alert__title">This page stopped working</h1>
          <p>The rest of the app is fine. Reload to try this page again.</p>
          <button type="button" className="btn btn--plate btn--small" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
