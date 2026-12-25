import { PUBLIC_USER } from "@/app/_consts/sharing";
import { canAccessAllContent } from "@/app/_server/actions/users";

type Loader<T> = (uuid: string, username?: string) => Promise<T | undefined>;

export const shownBy =
  <T>(load: Loader<T>) =>
  async (uuid: string, viewer?: string): Promise<T | null | undefined> => {
    const mine = viewer && (await load(uuid, viewer));
    if (mine) return mine;

    const found = await load(uuid);
    if (!found || (viewer && (await canAccessAllContent()))) return found;
    return (await load(uuid, PUBLIC_USER)) || null;
  };
