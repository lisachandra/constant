const TOOLBAR_NAME = "Constant";
const TOOLBAR_BUTTON_ID = "ConstantBridge";
const TOOLBAR_BUTTON_TOOLTIP = "Toggle the Constant plugin bridge status panel.";
const WIDGET_ID = "lisachandra.constant.bridge";
const WIDGET_TITLE = "Constant Bridge";

declare global {
	interface DockWidgetPluginGui {
		Title: string;
	}
}

export interface ConstantStudioUiActions {
	onFlush(): void;
	onReconnect(): void;
}

export interface ConstantStudioUi {
	dispose(): void;
	setActive(active: boolean): void;
	setStatus(text: string): void;
}

export function createConstantStudioUi(
	plugin: Plugin,
	actions: ConstantStudioUiActions,
): ConstantStudioUi {
	const widget = plugin.CreateDockWidgetPluginGuiAsync(
		WIDGET_ID,
		new DockWidgetPluginGuiInfo(Enum.InitialDockState.Right, true, false, 320, 180, 260, 140),
	);
	widget.Title = WIDGET_TITLE;
	widget.Name = WIDGET_TITLE;

	const content = new Instance("Frame");
	content.Name = "Content";
	content.Size = UDim2.fromScale(1, 1);
	content.BackgroundColor3 = Color3.fromRGB(28, 28, 28);
	content.BorderSizePixel = 0;
	content.Parent = widget;

	const padding = new Instance("UIPadding");
	padding.PaddingTop = new UDim(0, 12);
	padding.PaddingBottom = new UDim(0, 12);
	padding.PaddingLeft = new UDim(0, 12);
	padding.PaddingRight = new UDim(0, 12);
	padding.Parent = content;

	const listLayout = new Instance("UIListLayout");
	listLayout.FillDirection = Enum.FillDirection.Vertical;
	listLayout.HorizontalAlignment = Enum.HorizontalAlignment.Left;
	listLayout.VerticalAlignment = Enum.VerticalAlignment.Top;
	listLayout.Padding = new UDim(0, 8);
	listLayout.Parent = content;

	const titleLabel = new Instance("TextLabel");
	titleLabel.Name = "Title";
	titleLabel.Size = new UDim2(1, 0, 0, 24);
	titleLabel.BackgroundTransparency = 1;
	titleLabel.Font = Enum.Font.BuilderSansBold;
	titleLabel.TextSize = 18;
	titleLabel.TextXAlignment = Enum.TextXAlignment.Left;
	titleLabel.TextColor3 = Color3.fromRGB(255, 255, 255);
	titleLabel.Text = "Constant Plugin Bridge";
	titleLabel.Parent = content;

	const statusLabel = new Instance("TextLabel");
	statusLabel.Name = "Status";
	statusLabel.Size = new UDim2(1, 0, 0, 22);
	statusLabel.BackgroundTransparency = 1;
	statusLabel.Font = Enum.Font.BuilderSans;
	statusLabel.TextSize = 16;
	statusLabel.TextWrapped = true;
	statusLabel.TextXAlignment = Enum.TextXAlignment.Left;
	statusLabel.TextColor3 = Color3.fromRGB(224, 224, 224);
	statusLabel.Text = "Starting...";
	statusLabel.Parent = content;

	const descriptionLabel = new Instance("TextLabel");
	descriptionLabel.Name = "Description";
	descriptionLabel.Size = new UDim2(1, 0, 0, 40);
	descriptionLabel.BackgroundTransparency = 1;
	descriptionLabel.Font = Enum.Font.BuilderSans;
	descriptionLabel.TextSize = 14;
	descriptionLabel.TextWrapped = true;
	descriptionLabel.TextXAlignment = Enum.TextXAlignment.Left;
	descriptionLabel.TextYAlignment = Enum.TextYAlignment.Top;
	descriptionLabel.TextColor3 = Color3.fromRGB(196, 196, 196);
	descriptionLabel.Text = "Auto-starts on Studio load and keeps listening when play mode begins.";
	descriptionLabel.Parent = content;

	const actionContainer = new Instance("Frame");
	actionContainer.Name = "Actions";
	actionContainer.Size = new UDim2(1, 0, 0, 32);
	actionContainer.BackgroundTransparency = 1;
	actionContainer.Parent = content;

	const actionLayout = new Instance("UIListLayout");
	actionLayout.FillDirection = Enum.FillDirection.Horizontal;
	actionLayout.HorizontalAlignment = Enum.HorizontalAlignment.Left;
	actionLayout.VerticalAlignment = Enum.VerticalAlignment.Center;
	actionLayout.Padding = new UDim(0, 8);
	actionLayout.Parent = actionContainer;

	const reconnectButton = new Instance("TextButton");
	reconnectButton.Name = "Reconnect";
	reconnectButton.Size = new UDim2(0, 112, 1, 0);
	reconnectButton.AutoButtonColor = true;
	reconnectButton.Font = Enum.Font.BuilderSansBold;
	reconnectButton.TextSize = 14;
	reconnectButton.TextColor3 = Color3.fromRGB(255, 255, 255);
	reconnectButton.BackgroundColor3 = Color3.fromRGB(55, 112, 255);
	reconnectButton.BorderSizePixel = 0;
	reconnectButton.Text = "Reconnect";
	reconnectButton.Parent = actionContainer;

	const flushButton = new Instance("TextButton");
	flushButton.Name = "Flush";
	flushButton.Size = new UDim2(0, 112, 1, 0);
	flushButton.AutoButtonColor = true;
	flushButton.Font = Enum.Font.BuilderSansBold;
	flushButton.TextSize = 14;
	flushButton.TextColor3 = Color3.fromRGB(255, 255, 255);
	flushButton.BackgroundColor3 = Color3.fromRGB(38, 166, 91);
	flushButton.BorderSizePixel = 0;
	flushButton.Text = "Flush All";
	flushButton.Parent = actionContainer;

	const toolbar = plugin.CreateToolbar(TOOLBAR_NAME);
	const toolbarButton = toolbar.CreateButton(
		TOOLBAR_BUTTON_ID,
		TOOLBAR_BUTTON_TOOLTIP,
		"rbxasset://textures/StudioSharedUI/animation_editor/icon_play.png",
	);
	const connections = new Array<RBXScriptConnection>();
	let active = true;
	const syncToolbar = (): void => {
		toolbarButton.SetActive(active && widget.Enabled);
	};

	connections.push(
		toolbarButton.Click.Connect(() => {
			widget.Enabled = !widget.Enabled;
		}),
		widget.GetPropertyChangedSignal("Enabled").Connect(() => {
			syncToolbar();
		}),
		reconnectButton.MouseButton1Click.Connect(() => {
			actions.onReconnect();
		}),
		flushButton.MouseButton1Click.Connect(() => {
			actions.onFlush();
		}),
	);

	return {
		dispose() {
			for (const connection of connections) {
				connection.Disconnect();
			}

			connections.clear();
		},
		setActive(isActive) {
			active = isActive;
			syncToolbar();
		},
		setStatus(text) {
			statusLabel.Text = text;
		},
	};
}
