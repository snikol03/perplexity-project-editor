import * as vscode from 'vscode';
import fetch from 'node-fetch'; // npm i -D node-fetch @types/node-fetch

export function activate(context: vscode.ExtensionContext) {
  const disposable = vscode.commands.registerCommand('perplexity.editProject', async () => {
    const apiKey = await context.secrets.get('perplexityApiKey');
    if (!apiKey) {
      vscode.window.showErrorMessage('Set Perplexity API key via command palette: Perplexity: Set API Key');
      return;
    }

    // Scan project files
    const files = await vscode.workspace.findFiles('**/*.{ts,js,py,md,json}', '**/node_modules/**', 100);
    const contexts = await Promise.all(files.slice(0, 20).map(async f => {
      const uri = f.fsPath;
      const content = await vscode.workspace.fs.readFile(vscode.Uri.file(uri));
      return `${uri}\n${Buffer.from(content).toString('utf-8')}\n\n`;
    })).then(r => r.join(''));

    // Prompt user
    const prompt = await vscode.window.showInputBox({ prompt: 'Describe changes (e.g., "Add error handling to APIs")' });
    if (!prompt) return;

    // Call Perplexity
    const response = await fetch('https://api.perplexity.ai/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'llama-3.1-sonar-large-128k-online', // Or latest
        messages: [{ role: 'user', content: `Project context:\n${contexts.slice(0, 100000)}\nTask: ${prompt}. Respond with JSON: {"edits": [{"file": "path/rel", "startLine": n, "startCol": n, "endLine": n, "endCol": n, "newText": "..."}]}` }]
      })
    });
    const data = await response.json();
    const edits = JSON.parse(data.choices[0].message.content).edits;

    // Apply edits with confirmation
    const we = new vscode.WorkspaceEdit();
    for (const edit of edits) {
      const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, edit.file);
      we.replace(uri, new vscode.Position(edit.startLine-1, edit.startCol-1), new vscode.Position(edit.endLine-1, edit.endCol-1), edit.newText);
    }
    const approved = await vscode.window.showInformationMessage('Apply AI edits?', 'Yes', 'No');
    if (approved === 'Yes') vscode.workspace.applyEdit(we);
  });

  // Add set key command
  context.subscriptions.push(vscode.commands.registerCommand('perplexity.setApiKey', async () => {
    const key = await vscode.window.showInputBox({ password: true });
    if (key) context.secrets.store('perplexityApiKey', key);
  }));

  context.subscriptions.push(disposable);
}
