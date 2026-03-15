import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext) {
  // Set API Key command
  const setKeyDisposable = vscode.commands.registerCommand('perplexity.setApiKey', async () => {
    const key = await vscode.window.showInputBox({ 
      prompt: 'Enter your Perplexity API key', 
      password: true 
    });
    if (key) {
      await context.secrets.store('perplexityApiKey', key);
      vscode.window.showInformationMessage('✅ Perplexity API key saved!');
    }
  });

  // Main edit command  
  const editDisposable = vscode.commands.registerCommand('perplexity.editProject', async () => {
    const apiKey = await context.secrets.get('perplexityApiKey');
    if (!apiKey) {
      vscode.window.showErrorMessage('Please set Perplexity API key first: Cmd+Shift+P > "Perplexity: Set API Key"');
      return;
    }

    if (!vscode.workspace.workspaceFolders) {
      vscode.window.showErrorMessage('No folder open. Open a project folder first.');
      return;
    }

    // Scan project files
    const files = await vscode.workspace.findFiles(
      '**/*.{ts,js,py,jsx,tsx,html,css,md,json,yaml,yml}', 
      '**/node_modules/**', 
      50
    );

    vscode.window.showInformationMessage(`Scanning ${files.length} project files...`);

    // Read file contents
    const contexts: string[] = [];
    for (const file of files.slice(0, 20)) {
      try {
        const content = await vscode.workspace.fs.readFile(file);
        const text = new TextDecoder().decode(content);
        const relativePath = vscode.workspace.asRelativePath(file);
        contexts.push(`--- ${relativePath} ---\n${text.slice(0, 4000)}\n\n`);
      } catch (e) {
        // Skip unreadable files
      }
    }

    const fullContext = contexts.join('').slice(0, 90000);

    // User prompt
    const prompt = await vscode.window.showInputBox({ 
      prompt: 'Describe changes (e.g., "Add error handling to APIs")',
      value: 'Improve code quality and fix issues'
    });
    if (!prompt) return;

    const fullPrompt = `Project context:\n${fullContext}\n\nTASK: ${prompt}\n\nReturn ONLY valid JSON:
{
  "edits": [
    {
      "file": "relative/path/to/file.ext", 
      "startLine": 5,
      "startCol": 0, 
      "endLine": 5,
      "endCol": 10,
      "newText": "replacement text"
    }
  ],
  "summary": "brief summary"
}`;

    try {
      vscode.window.showInformationMessage('Calling Perplexity AI...');

      const response = await fetch('https://api.perplexity.ai/chat/completions', {
        method: 'POST',
        headers: { 
          'Authorization': `Bearer ${apiKey}`, 
          'Content-Type': 'application/json' 
        },
        body: JSON.stringify({
          model: 'llama-3.1-sonar-large-128k-online',
          messages: [{ role: 'user', content: fullPrompt }],
          max_tokens: 4000
        })
      });

      if (!response.ok) {
        vscode.window.showErrorMessage(`API Error: ${response.status}`);
        return;
      }

      const data = await response.json() as { 
        choices: Array<{ message: { content: string } }> 
      };
      
      const content = data.choices[0]?.message.content || '';
      const parsed = JSON.parse(content) as {
        edits: Array<{
          file: string;
          startLine: number;
          startCol: number;
          endLine: number;
          endCol: number;
          newText: string;
        }>;
        summary: string;
      };

      if (!parsed.edits?.length) {
        vscode.window.showWarningMessage('No edits from AI');
        return;
      }

      // Preview edits
      const preview = parsed.edits.map(e => 
        `${e.file}: lines ${e.startLine}-${e.endLine}`
      ).join('\n');
      
      const apply = await vscode.window.showInformationMessage(
        `AI suggests ${parsed.edits.length} edits:\n${preview}`, 
        'Apply', 'Cancel'
      );

      if (apply !== 'Apply') return;

      // Apply edits
      const workspaceEdit = new vscode.WorkspaceEdit();
      const root = vscode.workspace.workspaceFolders![0].uri;

      for (const edit of parsed.edits) {
        const fileUri = vscode.Uri.joinPath(root, edit.file);
        const start = new vscode.Position(edit.startLine - 1, edit.startCol);
        const end = new vscode.Position(edit.endLine - 1, edit.endCol);
        const range = new vscode.Range(start, end);
        
        workspaceEdit.replace(fileUri, range, edit.newText);
      }

      const success = await vscode.workspace.applyEdit(workspaceEdit);
      if (success) {
        vscode.window.showInformationMessage(`✅ Applied ${parsed.edits.length} edits!`);
        vscode.commands.executeCommand('workbench.action.files.saveAll');
      }

    } catch (error: any) {
      vscode.window.showErrorMessage(`Error: ${error.message}`);
    }
  });

  // FIXED: Add disposables AFTER they're created
  context.subscriptions.push(setKeyDisposable, editDisposable);
}

export function deactivate() {}
