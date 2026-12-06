// "Sign in with Google" via Google Identity Services. Loaded on demand by GoogleSignInButton.razor.
//
// Google's script draws its own button into the given element. When the user picks an account, it
// hands us an ID token (a JWT signed by Google), which goes to .NET (OnGoogleCredential) and then to
// the server (POST api/auth/google) to be verified. No client secret is involved.

interface DotNetRef {
  invokeMethodAsync(method: string, ...args: unknown[]): Promise<unknown>;
}

interface CredentialResponse {
  credential: string;
}

interface GoogleIdentityServices {
  accounts: {
    id: {
      initialize(config: {
        client_id: string;
        callback: (response: CredentialResponse) => void;
        ux_mode?: "popup" | "redirect";
        auto_select?: boolean;
        cancel_on_tap_outside?: boolean;
        itp_support?: boolean;
      }): void;
      renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleIdentityServices;
  }
}

const SCRIPT_URL = "https://accounts.google.com/gsi/client";

let scriptLoading: Promise<void> | null = null;
let initializedFor: string | null = null;
// Several buttons can exist (header menu, landing dialog); the credential goes to the latest one.
let current: DotNetRef | null = null;

function loadScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  scriptLoading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptLoading = null;
      reject(new Error("Couldn't load Google sign-in."));
    };
    document.head.appendChild(script);
  });
  return scriptLoading;
}

// The button fills the element's width (Google allows 200-400 px).
export async function render(element: HTMLElement, clientId: string, dotnet: DotNetRef): Promise<void> {
  await loadScript();
  const id = window.google!.accounts.id;
  current = dotnet;
  if (initializedFor !== clientId) {
    id.initialize({
      client_id: clientId,
      callback: (response) => {
        void current?.invokeMethodAsync("OnGoogleCredential", response.credential);
      },
      ux_mode: "popup",
      auto_select: false,
      cancel_on_tap_outside: true,
      itp_support: true,
    });
    initializedFor = clientId;
  }

  element.replaceChildren();
  id.renderButton(element, {
    type: "standard",
    theme: "filled_black",
    size: "large",
    text: "continue_with",
    shape: "pill",
    logo_alignment: "center",
    width: Math.max(200, Math.min(400, Math.round(element.clientWidth || 320))),
  });
}

export function release(dotnet: DotNetRef): void {
  if (current === dotnet) current = null;
}

