import { flushCatalogSearchUsage } from "@/lib/features/catalog/searchUsage";
import { AlbumEntry } from "@/lib/features/catalog/types";
import { useAddToBin } from "@/src/hooks/binHooks";
import { Archive } from "@mui/icons-material";
import { IconButton, IconButtonProps, Tooltip } from "@mui/joy";

export default function AddToBin({
  album,
  ...props
}: IconButtonProps & { album: AlbumEntry }) {
  const { addToBin, loading: binLoading } = useAddToBin();

  return (
    // Catalog/bin/rotation rows always carry a real library.id; only LML rows go null.
    <Tooltip title={`Add ${album.title} to bin`}>
      <IconButton
        onClick={() => {
          flushCatalogSearchUsage();
          addToBin(album.id!);
        }}
        loading={binLoading}
        {...props}
      >
        <Archive />
      </IconButton>
    </Tooltip>
  );
}
