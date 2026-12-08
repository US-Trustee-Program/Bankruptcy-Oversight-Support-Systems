import { render, screen } from '@testing-library/react';
import ComboBox from '@/lib/components/combobox/ComboBox';
import Checkbox from '@/lib/components/uswds/Checkbox';
import Radio from '@/lib/components/uswds/Radio';
import TestingUtilities from '@/lib/testing/testing-utilities';

describe('toggleComboBoxItemSelection', () => {
  describe('when animation frames run later than the helper polls', () => {
    // jsdom runs requestAnimationFrame callbacks on its own ~16ms timer, so the ComboBox's
    // queued refocus could fire while waitFor polls, whether or not the helper waits for a
    // frame. Running frames on a slow timer means the refocus lands only after waitFor has
    // settled, so it has happened by the time the helper returns only if the helper waits for
    // a frame. Callbacks run in request order, so the refocus always runs before the helper's.
    const SLOW_FRAME_MS = 200;

    beforeEach(() => {
      let frame: FrameRequestCallback[] | null = null;
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
        if (!frame) {
          const callbacks: FrameRequestCallback[] = [];
          frame = callbacks;
          setTimeout(() => {
            frame = null;
            callbacks.forEach((cb) => cb(performance.now()));
          }, SLOW_FRAME_MS);
        }
        frame.push(callback);
        return 0;
      });
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    test('should return only after a single-select ComboBox restores focus to its input', async () => {
      render(
        <ComboBox
          id="state"
          label="State"
          options={[
            { label: 'Alabama', value: 'AL' },
            { label: 'California', value: 'CA' },
          ]}
          multiSelect={false}
        />,
      );

      await TestingUtilities.toggleComboBoxItemSelection('state', 1);

      expect(screen.getByRole('combobox')).toHaveFocus();
    });
  });

  test('should select an item when the id is not a valid CSS identifier', async () => {
    const id = 'state-case-001:john doe';
    render(
      <ComboBox
        id={id}
        label="State"
        options={[
          { label: 'Alabama', value: 'AL' },
          { label: 'California', value: 'CA' },
        ]}
        multiSelect={false}
      />,
    );

    await TestingUtilities.toggleComboBoxItemSelection(id, 1);

    expect(screen.getByRole('combobox')).toHaveValue('California');
  });
});

describe('selectCheckbox', () => {
  test('should check the checkbox when the id is not a valid CSS identifier', async () => {
    const id = 'case-001:john doe';
    render(<Checkbox id={id} value="1" label="John Doe" />);

    const checkbox = await TestingUtilities.selectCheckbox(id);

    expect(checkbox).toBeChecked();
  });
});

describe('selectRadio', () => {
  test('should check the radio when the id is not a valid CSS identifier', () => {
    const id = 'case-001:john doe';
    render(<Radio id={id} name="case" label="John Doe" value="1" />);

    const radio = TestingUtilities.selectRadio(id);

    expect(radio).toBeChecked();
  });
});

describe('clearComboBoxSelection', () => {
  test('should clear the selection when the id is not a valid CSS identifier', async () => {
    const id = 'state-case-001:john doe';
    render(
      <ComboBox
        id={id}
        label="State"
        options={[
          { label: 'Alabama', value: 'AL' },
          { label: 'California', value: 'CA' },
        ]}
        multiSelect={true}
      />,
    );
    await TestingUtilities.toggleComboBoxItemSelection(id, 1);

    await TestingUtilities.clearComboBoxSelection(id);

    expect(screen.getByTestId(`${id}-option-item-1`)).not.toHaveClass('selected');
  });
});
