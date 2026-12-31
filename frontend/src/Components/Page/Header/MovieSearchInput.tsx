import {
  useFloating,
  useInteractions,
  useListNavigation,
  useRole,
} from '@floating-ui/react';
import classNames from 'classnames';
import { push } from 'connected-react-router';
import { ExtendedKeyboardEvent } from 'mousetrap';
import React, {
  ChangeEvent,
  KeyboardEvent,
  MouseEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import { createSelector } from 'reselect';
import { useDebouncedCallback } from 'use-debounce';
import { Tag } from 'App/State/TagsAppState';
import Icon from 'Components/Icon';
import LoadingIndicator from 'Components/Loading/LoadingIndicator';
import useKeyboardShortcuts from 'Helpers/Hooks/useKeyboardShortcuts';
import { icons } from 'Helpers/Props';
import Movie from 'Movie/Movie';
import createAllMoviesSelector from 'Store/Selectors/createAllMoviesSelector';
import createDeepEqualSelector from 'Store/Selectors/createDeepEqualSelector';
import createTagsSelector from 'Store/Selectors/createTagsSelector';
import translate from 'Utilities/String/translate';
import MovieSearchResult from './MovieSearchResult';
import styles from './MovieSearchInput.css';

const ADD_NEW_TYPE = 'addNew';

interface Match {
  key: string;
  refIndex: number;
}

interface AddNewMovieSuggestion {
  type: 'addNew';
  title: string;
}

export interface SuggestedMovie
  extends Pick<
    Movie,
    | 'title'
    | 'originalTitle'
    | 'year'
    | 'titleSlug'
    | 'sortTitle'
    | 'images'
    | 'alternateTitles'
    | 'tmdbId'
    | 'imdbId'
    | 'wikidataId'
  > {
  firstCharacter: string;
  tags: Tag[];
}

interface MovieSuggestion {
  title: string;
  indices: number[];
  item: SuggestedMovie;
  matches: Match[];
  refIndex: number;
}

interface Section {
  title: string;
  loading?: boolean;
  suggestions: MovieSuggestion[] | AddNewMovieSuggestion[];
}

function isModifiedClick(event: MouseEvent) {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

function createUnoptimizedSelector() {
  return createSelector(
    createAllMoviesSelector(),
    createTagsSelector(),
    (allMovies, allTags) => {
      return allMovies.map((movie): SuggestedMovie => {
        const {
          title,
          originalTitle,
          year,
          titleSlug,
          sortTitle,
          images,
          alternateTitles = [],
          tmdbId,
          imdbId,
          wikidataId,
          tags = [],
        } = movie;

        return {
          title,
          originalTitle,
          year,
          titleSlug,
          sortTitle,
          images,
          alternateTitles,
          tmdbId,
          imdbId,
          wikidataId,
          firstCharacter: title.charAt(0).toLowerCase(),
          tags: tags.reduce<Tag[]>((acc, id) => {
            const matchingTag = allTags.find((tag) => tag.id === id);

            if (matchingTag) {
              acc.push(matchingTag);
            }

            return acc;
          }, []),
        };
      });
    }
  );
}

function createMoviesSelector() {
  return createDeepEqualSelector(
    createUnoptimizedSelector(),
    (movies) => movies
  );
}

function MovieSearchInput() {
  const movies = useSelector(createMoviesSelector());
  const dispatch = useDispatch();
  const { bindShortcut, unbindShortcut } = useKeyboardShortcuts();
  const sectionId = useId();

  const [value, setValue] = useState('');
  const [requestLoading, setRequestLoading] = useState(false);
  const [suggestions, setSuggestions] = useState<MovieSuggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<Array<HTMLElement | null>>([]);
  const worker = useRef<Worker | null>(null);
  const isLoading = useRef(false);
  const requestValue = useRef<string | null>(null);

  const isOpen = value.trim().length > 0;

  const { refs, context } = useFloating({
    open: isOpen,
  });

  const listNavigation = useListNavigation(context, {
    listRef,
    activeIndex,
    virtual: true,
    loop: true,
    onNavigate: setActiveIndex,
  });

  const role = useRole(context, { role: 'combobox' });

  const { getReferenceProps, getFloatingProps, getItemProps } = useInteractions(
    [listNavigation, role]
  );

  const suggestionGroups = useMemo(() => {
    const result: Section[] = [];

    if (suggestions.length || isLoading.current) {
      result.push({
        title: translate('ExistingMovies'),
        loading: isLoading.current,
        suggestions,
      });
    }

    result.push({
      title: translate('AddNewMovie'),
      suggestions: [
        {
          type: ADD_NEW_TYPE,
          title: value,
        },
      ],
    });

    return result;
  }, [suggestions, value]);

  const addNewPath = `${window.Radarr.urlBase}/add/new?term=${encodeURIComponent(
    value
  )}`;

  const handleSuggestionsReceived = useCallback(
    (message: { data: { value: string; suggestions: MovieSuggestion[] } }) => {
      const { value, suggestions } = message.data;

      if (!isLoading.current) {
        requestValue.current = null;
        setRequestLoading(false);
      } else if (value === requestValue.current) {
        setSuggestions(suggestions);
        setActiveIndex(null);
        requestValue.current = null;
        setRequestLoading(false);
        isLoading.current = false;
        // setLoading(false);
      } else {
        setSuggestions(suggestions);
        setActiveIndex(null);
        setRequestLoading(true);

        worker.current?.postMessage({ value: requestValue.current });
      }
    },
    []
  );

  const requestSuggestions = useDebouncedCallback((value: string) => {
    if (!isLoading.current) {
      return;
    }

    requestValue.current = value;
    setRequestLoading(true);

    if (!requestLoading) {
      worker.current?.postMessage({ value });
    }
  }, 250);

  const reset = useCallback(() => {
    setValue('');
    setSuggestions([]);
    setActiveIndex(null);
    // setLoading(false);
    isLoading.current = false;
  }, []);

  const focusInput = useCallback((event: ExtendedKeyboardEvent) => {
    event.preventDefault();
    inputRef.current?.focus();
  }, []);

  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const newValue = event.target.value;

      setValue(newValue);
      setActiveIndex(null);

      if (newValue.trim().length) {
        isLoading.current = true;
        requestSuggestions(newValue);
      } else {
        setSuggestions([]);
        isLoading.current = false;
      }
    },
    [requestSuggestions]
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.shiftKey || event.altKey || event.ctrlKey) {
        return;
      }

      if (event.key === 'Escape') {
        reset();
        return;
      }

      if (event.key !== 'Tab' && event.key !== 'Enter') {
        return;
      }

      if (!suggestions.length || activeIndex === suggestions.length) {
        dispatch(push(addNewPath));

        inputRef.current?.blur();
        reset();

        return;
      }

      // If a suggestion is not selected go to the first movie,
      // otherwise go to the selected movie.

      const selectedSuggestion =
        activeIndex == null ? suggestions[0] : suggestions[activeIndex];

      dispatch(
        push(
          `${window.Radarr.urlBase}/movie/${selectedSuggestion.item.titleSlug}`
        )
      );

      inputRef.current?.blur();
      reset();
    },
    [activeIndex, addNewPath, suggestions, dispatch, reset]
  );

  const handleBlur = useCallback(() => {
    reset();
  }, [reset]);

  // Keeps the input focused, so the dropdown stays open until the click.
  const handleDropdownMouseDown = useCallback((event: MouseEvent) => {
    event.preventDefault();
  }, []);

  const handleSuggestionClick = useCallback(
    (event: MouseEvent) => {
      if (isModifiedClick(event)) {
        return;
      }

      inputRef.current?.blur();
      reset();
    },
    [reset]
  );

  const setInputRef = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      refs.setReference(node);
    },
    [refs]
  );

  useEffect(() => {
    worker.current = new Worker(new URL('./fuse.worker.ts', import.meta.url));
    worker.current.postMessage({
      publicPath: `${window.Radarr.urlBase.replace(/\/+$/, '')}/`,
    });

    return () => {
      worker.current?.terminate();
      worker.current = null;
    };
  }, []);

  useEffect(() => {
    worker.current?.postMessage({ movies });
  }, [movies]);

  useEffect(() => {
    worker.current?.addEventListener(
      'message',
      handleSuggestionsReceived,
      false
    );

    return () => {
      if (worker.current) {
        worker.current.removeEventListener(
          'message',
          handleSuggestionsReceived,
          false
        );
      }
    };
  }, [handleSuggestionsReceived]);

  useEffect(() => {
    bindShortcut('focusMovieSearchInput', focusInput);

    return () => {
      unbindShortcut('focusMovieSearchInput');
    };
  }, [bindShortcut, unbindShortcut, focusInput]);

  let itemIndex = 0;

  return (
    <div className={styles.wrapper}>
      <Icon name={icons.SEARCH} />

      <div
        className={classNames(
          styles.container,
          isOpen && styles.containerOpen
        )}
      >
        <input
          {...getReferenceProps({
            ref: setInputRef,
            className: styles.input,
            type: 'text',
            name: 'movieSearch',
            value,
            placeholder: translate('Search'),
            autoComplete: 'off',
            spellCheck: false,
            onChange: handleChange,
            onKeyDown: handleKeyDown,
            onBlur: handleBlur,
          })}
        />

        {isOpen ? (
          <div
            {...getFloatingProps({
              ref: refs.setFloating,
              className: styles.movieContainer,
              onMouseDown: handleDropdownMouseDown,
            })}
          >
            <div className={styles.list}>
              {suggestionGroups.map((section, sectionIndex) => {
                const titleId = `${sectionId}-${sectionIndex}`;

                return (
                  <div
                    key={section.title}
                    role="group"
                    aria-labelledby={titleId}
                  >
                    <div id={titleId} className={styles.sectionTitle}>
                      {section.title}

                      {section.loading && (
                        <LoadingIndicator
                          className={styles.loading}
                          rippleClassName={styles.ripple}
                          size={20}
                        />
                      )}
                    </div>

                    {section.suggestions.map((item) => {
                      const index = itemIndex++;
                      const isActive = index === activeIndex;
                      const isAddNew = 'type' in item;

                      return (
                        <Link
                          key={isAddNew ? ADD_NEW_TYPE : item.item.titleSlug}
                          {...getItemProps({
                            ref: (node: HTMLAnchorElement | null) => {
                              listRef.current[index] = node;
                            },
                            active: isActive,
                            selected: isActive,
                          })}
                          className={classNames(
                            styles.listItem,
                            isActive && styles.highlighted
                          )}
                          to={
                            isAddNew
                              ? addNewPath
                              : `${window.Radarr.urlBase}/movie/${item.item.titleSlug}`
                          }
                          tabIndex={-1}
                          onClick={handleSuggestionClick}
                        >
                          {isAddNew ? (
                            <div className={styles.addNewMovieSuggestion}>
                              {translate('SearchForQuery', { query: value })}
                            </div>
                          ) : (
                            <MovieSearchResult
                              {...item.item}
                              match={item.matches[0]}
                            />
                          )}
                        </Link>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default MovieSearchInput;
