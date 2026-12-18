import Alert from "@cloudscape-design/components/alert";
import Container from "@cloudscape-design/components/container";
import Header from "@cloudscape-design/components/header";
import SpaceBetween from "@cloudscape-design/components/space-between";
import { useAiProviders } from "../api/queries";
import type { Me } from "../api/types";
import { ChatPanel } from "../components/ChatPanel";
import { RLink } from "../components/common";

export function AssistantPage({ me }: { me: Me }) {
  const providers = useAiProviders();
  const canManage = me.permissions.includes("core:ai:manage");
  const none = providers.isSuccess && providers.data.filter((p) => p.enabled).length === 0;
  return (
    <SpaceBetween size="l">
      <Header variant="h1" description="Ask about your money and projects, or ask for a change. The assistant looks numbers up in your data; changes are shown as a card and only happen when you press Confirm. The same conversation is in the side panel on every page (Ctrl or Cmd + K).">Assistant</Header>
      {none && (
        <Alert type="warning" header="No AI provider is set up">
          {canManage ? <>Add one on the <RLink to="/ai">AI settings</RLink> page (Claude, OpenAI, Gemini, DeepSeek or a local model).</> : "Ask an administrator to add one."}
        </Alert>
      )}
      <Alert type="info">Your questions, the name of the page you are on and the figures the assistant looks up are sent to the model provider you chose. Every request is recorded in the audit log without its content.</Alert>
      <Container><ChatPanel disabled={none} /></Container>
    </SpaceBetween>
  );
}
