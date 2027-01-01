"use client";

import { useGetRightbarQuery } from "@/lib/features/application/api";
import NowPlaying from "@/src/widgets/NowPlaying";
import { PlayArrowOutlined } from "@mui/icons-material";
import Stack from "@mui/joy/Stack";
import RightBarContentContainer from "./RightBarContentContainer";
import RightbarCloseButton from "./RightbarCloseButton";
import RightbarMiniSwitcher from "./RightbarMiniSwitcher";

export default function NowPlayingContent() {
  const { data: mini } = useGetRightbarQuery();

  return (
    <RightBarContentContainer
      label="Now Playing"
      startDecorator={<PlayArrowOutlined sx={{ mt: 0.5, mr: 1 }} />}
      endDecorator={
        <Stack direction="row" spacing={0.5} alignItems="center">
          <RightbarMiniSwitcher />
          <RightbarCloseButton />
        </Stack>
      }
    >
      <NowPlaying mini={mini ?? false} />
    </RightBarContentContainer>
  );
}
