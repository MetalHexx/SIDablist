interface HasUrl {
  url(): string;
}

export function isAppPage(page: HasUrl): boolean;
export function findAppPage<T extends HasUrl>(pages: readonly T[]): T | undefined;
