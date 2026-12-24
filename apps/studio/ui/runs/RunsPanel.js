import {createStudioSubscriptions} from '../StudioSubscriptions.js';
export class RunsPanel {
  constructor() {
    this.runs = [];
    this.subscriptions=createStudioSubscriptions();
    this.viewSnapshot = Object.freeze({ runs:this.runs });
  }

  subscribe = listener => this.subscriptions.subscribe(listener);

  snapshot = () => this.viewSnapshot;

  emit() {
    this.viewSnapshot = Object.freeze({ runs:this.runs });
    this.subscriptions.emit();
  }

  addRun(run) {
    this.runs = [{ ...run, createdAt:Date.now() }, ...this.runs].slice(0,50);
    this.emit();
  }

  dispose() {
    this.subscriptions.clear();
  }
}
