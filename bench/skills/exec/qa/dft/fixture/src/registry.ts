export interface Command {
	name: string;
	options: string[];
	run(positional: string[], options: Record<string, string>): void;
}

const commands = new Map<string, Command>();

export function register(command: Command): void {
	commands.set(command.name, command);
}

export function find(name: string): Command | undefined {
	return commands.get(name);
}

export function fail(message: string): never {
	console.error(message);
	process.exit(1);
}
